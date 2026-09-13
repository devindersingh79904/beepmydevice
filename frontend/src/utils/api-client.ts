/**
 * The app's single axios instance; a second one or a bare `fetch` would skip
 * these interceptors (auth token, correlation ID, envelope, session teardown).
 */

import axios from 'axios';
import type {AxiosInstance, AxiosResponse} from 'axios';
import Config from 'react-native-config';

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

function networkError(message: string): ApiError[] {
  return [{code: 'SYS_001', message}];
}

export function createApiClient(): AxiosInstance {
  const instance = axios.create({
    baseURL: Config.API_BASE_URL,
    timeout: API_TIMEOUT_MS,
    headers: {'Content-Type': 'application/json'},
  });

  instance.interceptors.request.use(async config => {
    const token = await getItem<string>(STORAGE_KEYS.AUTH_TOKEN);
    if (token !== null) {
      config.headers[AUTHORIZATION_HEADER] = `Bearer ${token}`;
    }
    config.headers[CORRELATION_ID_HEADER] = getCorrelationId();
    return config;
  });

  instance.interceptors.response.use(
    (response: AxiosResponse<ApiResponse<unknown>>) =>
      ({...response, data: response.data.data}) as AxiosResponse<
        ApiData<unknown>
      >,
    async error => {
      const envelope = axios.isAxiosError(error)
        ? (error.response?.data as ApiResponse<unknown> | undefined)
        : undefined;

      const errors: ApiError[] =
        envelope?.errors && envelope.errors.length > 0
          ? envelope.errors
          : networkError(
              'Could not reach the server. Check your connection and try again.',
            );

      // Only AUTH_002/AUTH_003 end the session; a permission denial is a banner.
      if (errors.some(item => SESSION_ENDED_CODES.includes(item.code))) {
        logger.warn('Session rejected; clearing stored credentials');
        await removeItem(STORAGE_KEYS.AUTH_TOKEN);
        await removeItem(STORAGE_KEYS.USER);
        unauthorizedHandler?.();
      }

      // ApiError[], not AxiosError, so no caller needs to import axios.
      return Promise.reject(errors);
    },
  );

  return instance;
}

export const apiClient: AxiosInstance = createApiClient();
