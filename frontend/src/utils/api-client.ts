/**
 * The app's single axios instance; a second one or a bare `fetch` would skip
 * these interceptors (auth token, correlation ID, envelope, session refresh
 * and teardown).
 *
 * Sessions (FEAT-003): the access token is renewed shortly before it expires,
 * and once more on an AUTH_002, through POST /auth/refresh; only when that is
 * refused does the session end. AUTH_003 ends it at once (D4).
 *
 * Mirrors `web/src/utils/api-client.ts`, differing only in token storage and
 * configuration source.
 */

import axios from 'axios';
import type {
  AxiosInstance,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios';
import Config from 'react-native-config';

import {API_STRINGS} from '@/constants/strings';
import type {ApiData, ApiError, ApiResponse} from '@/types/api';
import {SESSION_EXPIRED_CODE, isAuthError} from '@/types/api';

import {
  API_ROUTES,
  API_TIMEOUT_MS,
  AUTHORIZATION_HEADER,
  CORRELATION_ID_HEADER,
  STORAGE_KEYS,
} from './constants';
import type {SessionTokens} from './credentials';
import {
  accessTokenNeedsRefresh,
  clearSessionTokens,
  getAccessToken,
  getRefreshToken,
  saveSessionTokens,
} from './credentials';
import {getCorrelationId, getLogger} from './logger';
import {getItem, removeItem} from './storage';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** The refresh call itself: never refreshed, never retried. */
    skipSessionRefresh?: boolean;
    /** Already retried once after a refresh. */
    sessionRetried?: boolean;
  }
}

const logger = getLogger('api-client');

/** Outcome of one refresh: rejected means the session is over. */
type RefreshOutcome = 'refreshed' | 'rejected' | 'unavailable';

/** A slot, not an AuthContext import, to avoid an import cycle. */
let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

/**
 * Drops the credential the server just refused: the session if there is one,
 * else a guest's device token. Never DEVICE_ID, and never the install id the
 * registration is keyed on, so signing in again finds this phone's row (FE-001).
 */
async function clearCredentials(): Promise<void> {
  if ((await getAccessToken()) !== null) {
    await clearSessionTokens();
    await removeItem(STORAGE_KEYS.USER);
    return;
  }
  await removeItem(STORAGE_KEYS.DEVICE_TOKEN);
}

async function endSession(): Promise<void> {
  logger.warn('Session rejected; clearing stored credentials');
  await clearCredentials();
  unauthorizedHandler?.();
}

async function requestRefresh(
  instance: AxiosInstance,
): Promise<RefreshOutcome> {
  const refreshToken = await getRefreshToken();
  if (refreshToken === null) {
    return 'rejected';
  }
  try {
    const response = await instance.post<ApiData<SessionTokens>>(
      API_ROUTES.REFRESH,
      {refresh_token: refreshToken},
      {skipSessionRefresh: true},
    );
    await saveSessionTokens(response.data.content);
    return 'refreshed';
  } catch (errors) {
    // Refused by the server, or never reached it: only the first ends the session.
    const refused = Array.isArray(errors) && errors.some(isAuthError);
    return refused ? 'rejected' : 'unavailable';
  }
}

/** One refresh at a time: concurrent callers share it, so a token is never spent twice. */
let refreshInFlight: Promise<RefreshOutcome> | null = null;

function refreshOnce(instance: AxiosInstance): Promise<RefreshOutcome> {
  refreshInFlight ??= requestRefresh(instance).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/**
 * The access token to send now, renewed first if it is about to expire.
 * Null when signed out, or when the server refused the renewal (the session
 * is then ended).
 */
export async function getFreshAccessToken(
  instance: AxiosInstance = apiClient,
): Promise<string | null> {
  if (
    (await accessTokenNeedsRefresh()) &&
    (await refreshOnce(instance)) === 'rejected'
  ) {
    await endSession();
  }
  return getAccessToken();
}

/**
 * After an AUTH_002, refresh and replay the request once. Anything else that
 * ends the session (AUTH_003, a second AUTH_002) reads as rejected.
 */
async function retryAfterRefresh(
  instance: AxiosInstance,
  config: InternalAxiosRequestConfig | undefined,
  errors: ApiError[],
): Promise<AxiosResponse | RefreshOutcome> {
  const expired = errors.some(item => item.code === SESSION_EXPIRED_CODE);
  if (config === undefined || !expired || config.sessionRetried === true) {
    return 'rejected';
  }
  const outcome = await refreshOnce(instance);
  return outcome === 'refreshed'
    ? instance.request({...config, sessionRetried: true})
    : outcome;
}

function networkError(message: string): ApiError[] {
  return [{code: 'SYS_001', message}];
}

/**
 * A 2xx that is not our envelope -- a captive-portal page, a proxy's error
 * page, an empty body -- must fail like a network error, not as a TypeError
 * deep inside a screen.
 */
function isEnvelope(body: unknown): body is ApiResponse<unknown> {
  return (
    typeof body === 'object' &&
    body !== null &&
    typeof (body as ApiResponse<unknown>).data === 'object' &&
    (body as ApiResponse<unknown>).data !== null
  );
}

export function createApiClient(): AxiosInstance {
  const instance = axios.create({
    baseURL: Config.API_BASE_URL,
    timeout: API_TIMEOUT_MS,
    headers: {'Content-Type': 'application/json'},
  });

  instance.interceptors.request.use(async config => {
    // A session wins over a guest device token left behind from before it.
    const token = config.skipSessionRefresh
      ? null
      : ((await getFreshAccessToken(instance)) ??
        (await getItem<string>(STORAGE_KEYS.DEVICE_TOKEN)));
    if (token !== null) {
      config.headers[AUTHORIZATION_HEADER] = `Bearer ${token}`;
    }
    config.headers[CORRELATION_ID_HEADER] = getCorrelationId();
    return config;
  });

  instance.interceptors.response.use(
    (response: AxiosResponse<unknown>) => {
      if (!isEnvelope(response.data)) {
        logger.warn('The server answered with something other than JSON');
        return Promise.reject(networkError(API_STRINGS.UNEXPECTED_RESPONSE));
      }
      return {...response, data: response.data.data} as AxiosResponse<
        ApiData<unknown>
      >;
    },
    async error => {
      const envelope = axios.isAxiosError(error)
        ? (error.response?.data as ApiResponse<unknown> | undefined)
        : undefined;

      const errors: ApiError[] =
        envelope?.errors && envelope.errors.length > 0
          ? envelope.errors
          : networkError(API_STRINGS.UNREACHABLE);

      // Only AUTH_002/AUTH_003 end the session (D4); a permission denial is
      // a banner. The refresh call reports its own failure to refreshOnce.
      const config = axios.isAxiosError(error) ? error.config : undefined;
      if (errors.some(isAuthError) && config?.skipSessionRefresh !== true) {
        const recovered = await retryAfterRefresh(instance, config, errors);
        if (typeof recovered !== 'string') {
          return recovered;
        }
        // Unreachable is not refused: keep the session for the next try.
        if (recovered === 'rejected') {
          await endSession();
        }
      }

      // ApiError[], not AxiosError, so no caller needs to import axios.
      return Promise.reject(errors);
    },
  );

  return instance;
}

export const apiClient: AxiosInstance = createApiClient();
