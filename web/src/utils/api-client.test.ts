/**
 * Session refresh (FEAT-003) and which errors end the session (D4), through
 * the real axios instance with a fake backend behind it.
 */

import {AxiosError} from 'axios';
import type {AxiosResponse, InternalAxiosRequestConfig} from 'axios';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import type {ApiError} from '@/types/api';
import type {AuthToken, Session} from '@/types/models';

import {apiClient, get, getFreshAccessToken, setUnauthorizedHandler} from './api-client';
import {API_ROUTES, AUTHORIZATION_HEADER, STORAGE_KEYS} from './constants';
import {getItem, getJson, setItem, setJson} from './storage';

const EXPIRED: ApiError = {code: 'AUTH_002', message: 'expired'};
const INVALID: ApiError = {code: 'AUTH_003', message: 'invalid'};
const MINUTE_MS = 60_000;
const NEXT_WEEK = '2099-01-08T00:00:00.000Z';

function issued(access: string, refresh = `${access}-refresh`): AuthToken {
  return {
    user_id: 'user-1',
    token: access,
    token_type: 'Bearer',
    expires_at: new Date(Date.now() + 15 * MINUTE_MS).toISOString(),
    refresh_token: refresh,
    refresh_expires_at: NEXT_WEEK,
    terms_version: null,
  };
}

/** A signed-in session whose access token expires `expiresInMs` from now. */
function storeSession(access: string, expiresInMs: number): void {
  setItem(STORAGE_KEYS.AUTH_TOKEN, access);
  setItem(STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT, new Date(Date.now() + expiresInMs).toISOString());
  setItem(STORAGE_KEYS.REFRESH_TOKEN, 'refresh-1');
  setJson(STORAGE_KEYS.SESSION, {
    user_id: 'user-1',
    email: 'admin@example.com',
    expires_at: '2099-01-01T00:00:00.000Z',
  } satisfies Session);
}

function reply(config: InternalAxiosRequestConfig, status: number, body: unknown): AxiosResponse {
  const failed = status >= 400;
  const response: AxiosResponse = {
    data: {
      success: !failed,
      status_code: status,
      data: failed ? null : {content: body},
      errors: failed ? body : [],
      correlation_id: 'test',
      timestamp: '2026-12-05T00:00:00Z',
    },
    status,
    statusText: '',
    headers: {},
    config,
  };
  if (failed) {
    throw new AxiosError('failed', 'ERR_BAD_REQUEST', config, null, response);
  }
  return response;
}

describe('api client session refresh', () => {
  let ended: ReturnType<typeof vi.fn>;
  let refreshBodies: unknown[];
  let bearers: string[];

  /** /auth/refresh answers with `onRefresh`; every other route accepts only `valid`. */
  function serve(
    valid: string,
    onRefresh: (config: InternalAxiosRequestConfig) => AxiosResponse,
  ): void {
    apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
      if (config.url === API_ROUTES.REFRESH) {
        refreshBodies.push(JSON.parse(String(config.data)));
        return onRefresh(config);
      }
      const bearer = String(config.headers.get(AUTHORIZATION_HEADER) ?? '');
      bearers.push(bearer);
      return bearer === `Bearer ${valid}` ? reply(config, 200, {ok: true}) : reply(config, 401, [EXPIRED]);
    };
  }

  beforeEach(() => {
    window.localStorage.clear();
    ended = vi.fn();
    setUnauthorizedHandler(ended);
    refreshBodies = [];
    bearers = [];
  });

  afterEach(() => setUnauthorizedHandler(null));

  it('renews the access token shortly before it expires', async () => {
    storeSession('old-access', MINUTE_MS / 2);
    serve('new-access', config => reply(config, 200, issued('new-access', 'refresh-2')));

    await get('/devices/list');

    expect(refreshBodies).toEqual([{refresh_token: 'refresh-1'}]);
    expect(bearers).toEqual(['Bearer new-access']);
    expect(getItem(STORAGE_KEYS.REFRESH_TOKEN)).toBe('refresh-2');
    // The stored session now lasts as long as the renewed refresh token.
    expect(getJson<Session>(STORAGE_KEYS.SESSION)?.expires_at).toBe(NEXT_WEEK);
  });

  it('refreshes once on AUTH_002 and replays the request', async () => {
    storeSession('old-access', 60 * MINUTE_MS);
    serve('new-access', config => reply(config, 200, issued('new-access')));

    await expect(get('/devices/list')).resolves.toEqual({ok: true});

    expect(bearers).toEqual(['Bearer old-access', 'Bearer new-access']);
    expect(refreshBodies).toHaveLength(1);
    expect(ended).not.toHaveBeenCalled();
  });

  it('shares one refresh between concurrent requests', async () => {
    storeSession('old-access', 60 * MINUTE_MS);
    serve('new-access', config => reply(config, 200, issued('new-access')));

    await Promise.all([get('/a'), get('/b'), get('/c')]);

    expect(refreshBodies).toHaveLength(1);
  });

  it('ends the session when the refresh is refused', async () => {
    storeSession('old-access', 60 * MINUTE_MS);
    serve('never', config => reply(config, 401, [INVALID]));

    await expect(get('/devices/list')).rejects.toEqual([EXPIRED]);

    expect(ended).toHaveBeenCalledTimes(1);
    expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBeNull();
    expect(getItem(STORAGE_KEYS.REFRESH_TOKEN)).toBeNull();
    expect(getItem(STORAGE_KEYS.SESSION)).toBeNull();
  });

  it('does not retry the same request twice', async () => {
    storeSession('old-access', 60 * MINUTE_MS);
    serve('never', config => reply(config, 200, issued('new-access')));

    await expect(get('/devices/list')).rejects.toEqual([EXPIRED]);

    expect(bearers).toHaveLength(2);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('keeps the session when the refresh cannot reach the server', async () => {
    storeSession('old-access', 60 * MINUTE_MS);
    serve('never', config => {
      throw new AxiosError('Network Error', 'ERR_NETWORK', config);
    });

    await expect(get('/devices/list')).rejects.toEqual([EXPIRED]);

    expect(ended).not.toHaveBeenCalled();
    expect(getItem(STORAGE_KEYS.REFRESH_TOKEN)).toBe('refresh-1');
  });

  it('ends the session on AUTH_003 without trying to refresh', async () => {
    storeSession('old-access', 60 * MINUTE_MS);
    apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) =>
      reply(config, 401, [INVALID]);

    await expect(get('/devices/list')).rejects.toEqual([INVALID]);

    expect(refreshBodies).toHaveLength(0);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['AUTH_001, a wrong password', {code: 'AUTH_001', message: 'Wrong'}],
    ['AUTH_004, a denied permission', {code: 'AUTH_004', message: 'No'}],
    ['AUTH_003 on a field, a stale reset link', {code: 'AUTH_003', message: 'Bad', field: 'token'}],
    ['RATE_001, too many attempts', {code: 'RATE_001', message: 'Wait'}],
  ])('keeps the session on %s', async (_label, error: ApiError) => {
    storeSession('old-access', 60 * MINUTE_MS);
    apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) =>
      reply(config, 401, [error]);

    await expect(get('/x')).rejects.toEqual([error]);

    expect(ended).not.toHaveBeenCalled();
    expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('old-access');
  });

  it('hands the status socket a renewed token', async () => {
    storeSession('old-access', 0);
    serve('new-access', config => reply(config, 200, issued('new-access')));

    await expect(getFreshAccessToken()).resolves.toBe('new-access');
  });

  it('hands the status socket nothing once the session is refused', async () => {
    storeSession('old-access', 0);
    serve('never', config => reply(config, 401, [INVALID]));

    await expect(getFreshAccessToken()).resolves.toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
  });
});
