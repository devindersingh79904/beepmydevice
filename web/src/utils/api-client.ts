/**
 * The one configured axios instance. A second instance or a bare `fetch`
 * bypasses the interceptors: no bearer token, no correlation ID. Every path
 * comes from `API_ROUTES`.
 *
 * Sessions (FEAT-003): the access token is renewed shortly before it expires,
 * and once more on an AUTH_002, through POST /auth/refresh; only when that is
 * refused does the session end. AUTH_003 ends it at once (D4). Tabs share
 * the tokens and refresh one at a time (R-007, `refresh-lock.ts`).
 *
 * Each request records whose session it was made under, before it waits for
 * a token. If another tab signs in as someone else before it is sent, it is
 * never sent; before it is answered, it is never replayed; and a refresh it
 * started never writes tokens back over the new state.
 *
 * Mirrors `frontend/src/utils/api-client.ts`, differing in token storage,
 * configuration source, and the web-only cross-tab handling (refresh lock in
 * `refresh-lock.ts`, per-request `sessionUserId`, superseded requests), which
 * an app with a single session does not need.
 */

import axios from 'axios';
import type {AxiosError, AxiosInstance, AxiosResponse, InternalAxiosRequestConfig} from 'axios';

import type {ApiError, ApiResponse, Paged, PaginationMeta} from '@/types/api';
import {SESSION_EXPIRED_CODE, isAuthError} from '@/types/api';
import type {Session} from '@/types/models';

import {env} from '@/config/env';
import {API_ERROR_STRINGS} from '@/constants/strings';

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
import {withRefreshLock} from './refresh-lock';
import {getJson, removeItem} from './storage';

declare module 'axios' {
  interface AxiosRequestConfig {
    /** The refresh call itself: never refreshed, never retried. */
    skipSessionRefresh?: boolean;
    /** Already retried once after a refresh. */
    sessionRetried?: boolean;
    /** The user whose session sent the request; null when signed out. Set by the interceptor. */
    sessionUserId?: string | null;
  }
}

const logger = getLogger('api-client');

/**
 * Outcome of one refresh: rejected means the session is over; superseded
 * means another tab replaced it with a different user's, which must be left
 * alone and must not answer for the old one.
 */
type RefreshOutcome = 'refreshed' | 'rejected' | 'unavailable' | 'superseded';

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
    return transportError(API_ERROR_STRINGS.noErrorBody(error.response.status));
  }

  if (error.code === 'ECONNABORTED') {
    return transportError(API_ERROR_STRINGS.TIMEOUT);
  }

  return transportError(API_ERROR_STRINGS.UNREACHABLE);
}

/** The signed-in user, or null. Read from storage, so it reflects every tab. */
function sessionUserId(): string | null {
  return getJson<Session>(STORAGE_KEYS.SESSION)?.user_id ?? null;
}

/**
 * The tokens are no longer the ones a refresh started from: gone means another
 * tab signed out; a different user means it signed in as someone else; the
 * same user means it rotated them, and they serve this tab as well.
 */
function outcomeOfChangedSession(userBefore: string | null): RefreshOutcome {
  if (getRefreshToken() === null) {
    return 'rejected';
  }
  return sessionUserId() === userBefore ? 'refreshed' : 'superseded';
}

function endSession(): void {
  clearSessionTokens();
  removeItem(STORAGE_KEYS.SESSION);
  unauthorizedHandler?.();
}

/** POST /auth/refresh: the new tokens, or what the failure means for the session. */
async function fetchRefresh(
  instance: AxiosInstance,
  refreshToken: string,
): Promise<SessionTokens | RefreshOutcome> {
  try {
    const response = await instance.post<ApiResponse<SessionTokens>>(
      API_ROUTES.REFRESH,
      {refresh_token: refreshToken},
      {skipSessionRefresh: true},
    );
    return unwrap(response);
  } catch (errors) {
    // Refused by the server, or never reached it: only the first ends the session.
    return isApiErrorArray(errors) && errors.some(isAuthError) ? 'rejected' : 'unavailable';
  }
}

/**
 * Spends `refreshToken`. Its answer, tokens or refusal, counts only if that
 * token is still the stored one: a sign-out in another tab while the request
 * was out must stay a sign-out, not be undone by writing rotated tokens back,
 * and a refusal of the old session must not end a new one.
 */
async function postRefresh(
  instance: AxiosInstance,
  refreshToken: string,
  userBefore: string | null,
): Promise<RefreshOutcome> {
  const answer = await fetchRefresh(instance, refreshToken);
  if (getRefreshToken() !== refreshToken) {
    logger.debug('Session changed during the refresh; its answer is discarded');
    return outcomeOfChangedSession(userBefore);
  }
  if (typeof answer === 'string') {
    return answer;
  }
  saveSessionTokens(answer);
  return 'refreshed';
}

/**
 * Refresh under the cross-tab lock (R-007). The refresh token is read before
 * waiting and again after: if another tab rotated it meanwhile, its new tokens
 * are already in storage and spending the old one would look like theft. That
 * counts as refreshed only while the session is still the same user's.
 */
async function requestRefresh(instance: AxiosInstance): Promise<RefreshOutcome> {
  const seen = getRefreshToken();
  if (seen === null) {
    return 'rejected';
  }
  const userBefore = sessionUserId();
  return withRefreshLock(async (): Promise<RefreshOutcome> => {
    if (getRefreshToken() !== seen) {
      logger.debug('Session changed by another tab while waiting to refresh');
      return outcomeOfChangedSession(userBefore);
    }
    return postRefresh(instance, seen, userBefore);
  });
}

/** One refresh at a time in this tab: concurrent callers share it, so a token is never spent twice. */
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

/** True while the stored session is still the user's that sent `config`. */
function sameSessionUser(config: InternalAxiosRequestConfig): boolean {
  return sessionUserId() === (config.sessionUserId ?? null);
}

/**
 * After an AUTH_002, refresh and replay the request once. Anything else that
 * ends the session (AUTH_003, a second AUTH_002) reads as rejected. A request
 * sent under one user's session is never replayed under another's.
 */
async function retryAfterRefresh(
  instance: AxiosInstance,
  config: InternalAxiosRequestConfig | undefined,
  errors: ApiError[],
): Promise<AxiosResponse | RefreshOutcome> {
  // Whatever it says, an answer to the previous user's request ends nobody's session.
  if (config !== undefined && !sameSessionUser(config)) {
    return 'superseded';
  }
  const expired = errors.some(item => item.code === SESSION_EXPIRED_CODE);
  if (config === undefined || !expired || config.sessionRetried === true) {
    return 'rejected';
  }
  // Sent with a token another tab has since replaced: replay with the new one.
  const stored = getAccessToken();
  if (stored !== null && config.headers.get(AUTHORIZATION_HEADER) !== `Bearer ${stored}`) {
    return instance.request({...config, sessionRetried: true});
  }
  const outcome = await refreshOnce(instance);
  if (outcome !== 'refreshed') {
    return outcome;
  }
  // The refresh may have waited on another tab that signed in as someone else.
  return sameSessionUser(config) ? instance.request({...config, sessionRetried: true}) : 'superseded';
}

/** The rejection for an outcome that did not recover the request. */
function unrecoveredErrors(outcome: RefreshOutcome, errors: ApiError[]): ApiError[] {
  // Unreachable is not refused: keep the session for the next try, and say why
  // it failed rather than show nothing (the AUTH_002 is hidden from the user).
  return outcome === 'unavailable' ? transportError(API_ERROR_STRINGS.REFRESH_UNREACHABLE) : errors;
}

/**
 * Thrown by the request interceptor, before anything is sent, when the stored
 * session became another user's while the request waited for a token.
 */
class RequestSuperseded extends Error {
  constructor() {
    super('The session changed to another user before the request was sent.');
    this.name = 'RequestSuperseded';
  }
}

/**
 * What a superseded request rejects with. A session-ending code with no
 * `field`, so `toVisibleErrors` drops it like the AUTH_002 of any other
 * request the previous user left behind: the storage listener in AuthContext
 * is already moving the screen to the new user.
 */
const SUPERSEDED_ERROR: ApiError = {
  code: 'AUTH_003',
  message: API_ERROR_STRINGS.SUPERSEDED,
};

function withCorrelationId(config: InternalAxiosRequestConfig): InternalAxiosRequestConfig {
  config.headers.set(CORRELATION_ID_HEADER, getCorrelationId());
  return config;
}

function createApiClient(): AxiosInstance {
  const instance = axios.create({
    baseURL: env.apiBaseUrl,
    timeout: API_TIMEOUT_MS,
    headers: {'Content-Type': 'application/json'},
  });

  instance.interceptors.request.use(async config => {
    // Whose request this is, fixed before any wait: a replay keeps the user of
    // the original, and a refresh below may wait on another tab's sign-in.
    config.sessionUserId ??= sessionUserId();
    if (config.skipSessionRefresh) {
      return withCorrelationId(config);
    }
    const token = await getFreshAccessToken(instance);
    if (!sameSessionUser(config)) {
      throw new RequestSuperseded();
    }
    if (token !== null) {
      config.headers.set(AUTHORIZATION_HEADER, `Bearer ${token}`);
    }
    return withCorrelationId(config);
  });

  instance.interceptors.response.use(
    response => response,
    async (error: AxiosError<ApiResponse<unknown>> | RequestSuperseded) => {
      if (error instanceof RequestSuperseded) {
        logger.debug('Another user signed in before the request was sent; it was not sent');
        return Promise.reject([SUPERSEDED_ERROR]);
      }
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
        // Only a refusal ends the session; a superseded one belongs to someone else now.
        if (recovered === 'rejected') {
          endSession();
        }
        return Promise.reject(unrecoveredErrors(recovered, errors));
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
    throw transportError(API_ERROR_STRINGS.EMPTY_BODY);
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
    throw transportError(API_ERROR_STRINGS.EMPTY_BODY);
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

export async function patch<T>(url: string, body?: unknown): Promise<T> {
  const response = await apiClient.patch<ApiResponse<T>>(url, body);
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
  const message = value instanceof Error ? value.message : API_ERROR_STRINGS.GENERIC;
  return transportError(message);
}

/**
 * {@link toDisplayErrors} without the errors that ended the session (D4): the
 * interceptor has already signed the user out, so a banner would only flash.
 * AUTH_001 and AUTH_004 stay; they say something about the request.
 */
export function toVisibleErrors(value: unknown): ApiError[] {
  return toDisplayErrors(value).filter(item => !isAuthError(item));
}
