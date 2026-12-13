/**
 * The app's single axios instance; a second one or a bare `fetch` would skip
 * these interceptors (auth token, correlation ID, envelope, session refresh
 * and teardown).
 *
 * Sessions (FEAT-003): the access token is renewed shortly before it expires,
 * and once more on an AUTH_002, through POST /auth/refresh; only when that is
 * refused does the session end. AUTH_003 ends it at once (D4).
 *
 * A refresh that returns after the session it spent was signed out (or
 * replaced by a new sign-in) writes nothing back and ends nothing: the stored
 * session is no longer the one it renewed.
 *
 * Mirrors `web/src/utils/api-client.ts`, differing in token storage,
 * configuration source, and the web-only cross-tab handling (refresh lock,
 * per-request sessionUserId, requests superseded before they are sent), which
 * an app with a single session does not need.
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
  clearDeviceToken,
  clearSessionTokens,
  getAccessToken,
  getDeviceToken,
  getRefreshToken,
  saveSessionTokens,
} from './credentials';
import {getCorrelationId, getLogger} from './logger';
import {removeItem} from './storage';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** The refresh call itself: never refreshed, never retried. */
    skipSessionRefresh?: boolean;
    /** Already retried once after a refresh. */
    sessionRetried?: boolean;
  }
}

const logger = getLogger('api-client');

/**
 * Outcome of one refresh: rejected means the session is over; superseded
 * means the session it renewed was signed out or replaced while it was in
 * flight, so it must neither write tokens back nor end the current session.
 */
type RefreshOutcome = 'refreshed' | 'rejected' | 'unavailable' | 'superseded';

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
  await clearDeviceToken();
}

async function endSession(): Promise<void> {
  logger.warn('Session rejected; clearing stored credentials');
  await clearCredentials();
  unauthorizedHandler?.();
}

/** True while the stored refresh token is still the one this refresh spent. */
async function isStillSession(spent: string): Promise<boolean> {
  return (await getRefreshToken()) === spent;
}

async function requestRefresh(
  instance: AxiosInstance,
  refreshToken: string,
): Promise<RefreshOutcome> {
  try {
    const response = await instance.post<ApiData<SessionTokens>>(
      API_ROUTES.REFRESH,
      {refresh_token: refreshToken},
      {skipSessionRefresh: true},
    );
    // Signed out, or in again, meanwhile: never write the old session back.
    if (!(await isStillSession(refreshToken))) {
      logger.info('Session changed during refresh; discarding its tokens');
      return 'superseded';
    }
    await saveSessionTokens(response.data.content);
    return 'refreshed';
  } catch (errors) {
    // Refused by the server, or never reached it: only the first ends the
    // session, and only if it is still the session that was refused.
    const refused = Array.isArray(errors) && errors.some(isAuthError);
    if (!refused) {
      return 'unavailable';
    }
    return (await isStillSession(refreshToken)) ? 'rejected' : 'superseded';
  }
}

/**
 * One refresh per refresh token: concurrent callers of one session share it,
 * so a token is never spent twice, while a session signed in meanwhile starts
 * its own instead of joining the old one's (whose outcome is not its own).
 */
const refreshesInFlight = new Map<string, Promise<RefreshOutcome>>();

async function refreshOnce(instance: AxiosInstance): Promise<RefreshOutcome> {
  const refreshToken = await getRefreshToken();
  if (refreshToken === null) {
    return 'rejected';
  }
  let pending = refreshesInFlight.get(refreshToken);
  if (pending === undefined) {
    pending = requestRefresh(instance, refreshToken).finally(() => {
      refreshesInFlight.delete(refreshToken);
    });
    refreshesInFlight.set(refreshToken, pending);
  }
  return pending;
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
 * What a request rejects with when the refresh it waited on was superseded:
 * the session it was sent under was signed out or replaced meanwhile, so its
 * failure belongs to nobody on screen. A session-ending code with no `field`,
 * so ErrorContext drops it like any session-ending error; it is raised after
 * the interceptor's teardown decision, so it ends nothing. Mirrors
 * SUPERSEDED_ERROR in `web/src/utils/api-client.ts`.
 */
export const SUPERSEDED_ERROR: ApiError = {
  code: 'AUTH_003',
  message: 'The session changed while the request was out, so it was dropped.',
};

/**
 * What a request rejects with when its refresh did not recover it. Unreachable
 * is said as such (the AUTH_002 is hidden from the user); superseded is the
 * neutral error above; a refusal keeps the server's errors.
 */
function unrecoveredErrors(
  outcome: RefreshOutcome,
  errors: ApiError[],
): ApiError[] {
  if (outcome === 'unavailable') {
    return networkError(API_STRINGS.UNREACHABLE);
  }
  return outcome === 'superseded' ? [SUPERSEDED_ERROR] : errors;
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
        (await getDeviceToken()));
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
        // Unreachable is not refused: keep the session for the next try; a
        // superseded one belongs to someone else now.
        if (recovered === 'rejected') {
          await endSession();
        }
        return Promise.reject(unrecoveredErrors(recovered, errors));
      }

      // ApiError[], not AxiosError, so no caller needs to import axios.
      return Promise.reject(errors);
    },
  );

  return instance;
}

export const apiClient: AxiosInstance = createApiClient();
