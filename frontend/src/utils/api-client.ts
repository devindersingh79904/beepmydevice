/**
 * The app's single axios instance; a second one or a bare `fetch` would skip
 * these interceptors (auth token, correlation ID, envelope, session teardown).
 */

import axios from 'axios';
import type {AxiosInstance, AxiosResponse} from 'axios';
import Config from 'react-native-config';

import {API_STRINGS} from '@/constants/strings';
import type {ApiData, ApiError, ApiResponse} from '@/types/api';
import {SESSION_ENDED_CODES} from '@/types/api';

import {
  API_TIMEOUT_MS,
  AUTHORIZATION_HEADER,
  CORRELATION_ID_HEADER,
  STORAGE_KEYS,
} from './constants';
import {getCorrelationId, getLogger} from './logger';
import {getItem, removeItem} from './storage';

const logger = getLogger('api-client');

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
  if ((await getItem<string>(STORAGE_KEYS.AUTH_TOKEN)) !== null) {
    await removeItem(STORAGE_KEYS.AUTH_TOKEN);
    await removeItem(STORAGE_KEYS.USER);
    return;
  }
  await removeItem(STORAGE_KEYS.DEVICE_TOKEN);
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
    const token =
      (await getItem<string>(STORAGE_KEYS.AUTH_TOKEN)) ??
      (await getItem<string>(STORAGE_KEYS.DEVICE_TOKEN));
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

      // Only AUTH_002/AUTH_003 end the session; a permission denial is a banner.
      if (errors.some(item => SESSION_ENDED_CODES.includes(item.code))) {
        logger.warn('Session rejected; clearing stored credentials');
        await clearCredentials();
        unauthorizedHandler?.();
      }

      // ApiError[], not AxiosError, so no caller needs to import axios.
      return Promise.reject(errors);
    },
  );

  return instance;
}

export const apiClient: AxiosInstance = createApiClient();
