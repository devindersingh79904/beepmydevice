/**
 * The one configured axios instance. A second instance or a bare `fetch`
 * bypasses the interceptors: no bearer token, no correlation ID. Every path
 * comes from `API_ROUTES`.
 *
 * Sessions (FEAT-003): the access token is renewed shortly before it expires,
 * and once more on an AUTH_002, through POST /auth/refresh; only when that is
 * refused does the session end. AUTH_003 ends it at once (D4).
 *
 * Mirrors `frontend/src/utils/api-client.ts`, differing only in token storage
 * and configuration source.
 */

import axios from 'axios';
import type {AxiosError, AxiosInstance, AxiosResponse, InternalAxiosRequestConfig} from 'axios';

import type {ApiError, ApiResponse, Paged, PaginationMeta} from '@/types/api';
import {SESSION_EXPIRED_CODE, isAuthError} from '@/types/api';

import {env} from '@/config/env';

import {
  API_ROUTES,
  API_TIMEOUT_MS,
  AUTHORIZATION_HEADER,
  CORRELATION_ID_HEADER,
  STORAGE_KEYS,
} from './constants';
import {getCorrelationId} from './correlation';
import type {SessionTokens} from './credentials';
import {
  accessTokenNeedsRefresh,
  clearSessionTokens,
  getAccessToken,
  getRefreshToken,
  saveSessionTokens,
} from './credentials';
import {getLogger} from './logger';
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

/** Outcome of one refresh: rejected means the session is over. */
type RefreshOutcome = 'refreshed' | 'rejected' | 'unavailable';

/** A module-level slot rather than an import of AuthContext, which would be a cycle. */
let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function transportError(message: string): ApiError[] {
  return [{code: 'SYS_001', message}];
}

/** Distinguishes a proper envelope, a non-envelope reply (a proxy's 502), and no reply. */
function toApiErrors(error: AxiosError<ApiResponse<unknown>>): ApiError[] {
  const body = error.response?.data;

  if (body && Array.isArray(body.errors) && body.errors.length > 0) {
    return body.errors;
  }

  if (error.response) {
    return transportError(
      `The server returned ${error.response.status} without an error body.`,
    );
  }

  if (error.code === 'ECONNABORTED') {
    return transportError('The server took too long to respond.');
  }

  return transportError('Could not reach the server. Check that the API is running.');
}

function endSession(): void {
  clearSessionTokens();
  removeItem(STORAGE_KEYS.SESSION);
  unauthorizedHandler?.();
}

async function requestRefresh(instance: AxiosInstance): Promise<RefreshOutcome> {
  const refreshToken = getRefreshToken();
  if (refreshToken === null) {
    return 'rejected';
  }
  try {
    const response = await instance.post<ApiResponse<SessionTokens>>(
      API_ROUTES.REFRESH,
      {refresh_token: refreshToken},
      {skipSessionRefresh: true},
    );
    saveSessionTokens(unwrap(response));
    return 'refreshed';
  } catch (errors) {
    // Refused by the server, or never reached it: only the first ends the session.
    return isApiErrorArray(errors) && errors.some(isAuthError) ? 'rejected' : 'unavailable';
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
 * The access token to send now, renewed first if it is about to expire. Null
 * when signed out, or when the server refused the renewal (the session is then
 * ended). The status socket reads its token here too.
 */
export async function getFreshAccessToken(
  instance: AxiosInstance = apiClient,
): Promise<string | null> {
  if (accessTokenNeedsRefresh() && (await refreshOnce(instance)) === 'rejected') {
    endSession();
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
  return outcome === 'refreshed' ? instance.request({...config, sessionRetried: true}) : outcome;
}

function createApiClient(): AxiosInstance {
  const instance = axios.create({
    baseURL: env.apiBaseUrl,
    timeout: API_TIMEOUT_MS,
    headers: {'Content-Type': 'application/json'},
  });

  instance.interceptors.request.use(async config => {
    const token = config.skipSessionRefresh ? null : await getFreshAccessToken(instance);
    if (token !== null) {
      config.headers.set(AUTHORIZATION_HEADER, `Bearer ${token}`);
    }
    config.headers.set(CORRELATION_ID_HEADER, getCorrelationId());
    return config;
  });

  instance.interceptors.response.use(
    response => response,
    async (error: AxiosError<ApiResponse<unknown>>) => {
      const errors = toApiErrors(error);

      logger.error(
        `${error.config?.method?.toUpperCase() ?? 'REQUEST'} ${error.config?.url ?? '?'} failed`,
        undefined,
        {
          status: error.response?.status ?? 'no-response',
          codes: errors.map(item => item.code).join(','),
        },
      );

      // End the session here, once, and only on AUTH_002/AUTH_003 (D4).
      // Branches on the error code, not HTTP 401: a guest's 403 ALERT_005
      // must not log anyone out. The refresh call reports to refreshOnce.
      if (errors.some(isAuthError) && error.config?.skipSessionRefresh !== true) {
        const recovered = await retryAfterRefresh(instance, error.config, errors);
        if (typeof recovered !== 'string') {
          return recovered;
        }
        // Unreachable is not refused: keep the session for the next try.
        if (recovered === 'rejected') {
          endSession();
        }
      }

      return Promise.reject(errors);
    },
  );

  return instance;
}

export const apiClient = createApiClient();

/** The payload is at `response.data.content`, not `response.data.data`. */
function unwrap<T>(response: AxiosResponse<ApiResponse<T>>): T {
  const {data} = response.data;
  if (data === null || data === undefined) {
    throw transportError('The server returned an empty response body.');
  }
  return data.content;
}

export async function get<T>(url: string, params?: Record<string, unknown>): Promise<T> {
  const response = await apiClient.get<ApiResponse<T>>(url, {params});
  return unwrap(response);
}

export async function getPaged<T>(
  url: string,
  params?: Record<string, unknown>,
): Promise<Paged<T>> {
  const response = await apiClient.get<ApiResponse<T[]>>(url, {params});
  const {data} = response.data;
  if (data === null || data === undefined) {
    throw transportError('The server returned an empty response body.');
  }
  return {
    items: data.content,
    pagination: (data.pagination as PaginationMeta | undefined) ?? null,
  };
}

export async function post<T>(url: string, body?: unknown): Promise<T> {
  const response = await apiClient.post<ApiResponse<T>>(url, body);
  return unwrap(response);
}

export async function put<T>(url: string, body?: unknown): Promise<T> {
  const response = await apiClient.put<ApiResponse<T>>(url, body);
  return unwrap(response);
}

/** `body` is for the few DELETEs that need one, such as the password confirming account deletion. */
export async function del<T>(url: string, body?: unknown): Promise<T> {
  const response = await apiClient.delete<ApiResponse<T>>(url, {data: body});
  return unwrap(response);
}

/** Tells an interceptor rejection apart from a genuine programming error in a `catch`. */
export function isApiErrorArray(value: unknown): value is ApiError[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      item =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as ApiError).code === 'string' &&
        typeof (item as ApiError).message === 'string',
    )
  );
}

/** Coerce anything thrown into a displayable error array. */
export function toDisplayErrors(value: unknown): ApiError[] {
  if (isApiErrorArray(value)) {
    return value;
  }
  const message = value instanceof Error ? value.message : 'Something went wrong.';
  return transportError(message);
}
