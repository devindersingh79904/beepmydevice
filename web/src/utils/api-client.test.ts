/**
 * Session refresh (FEAT-003) and which errors end the session (D4), through
 * the real axios instance with a fake backend behind it.
 */

import {AxiosError} from 'axios';
import type {AxiosResponse, InternalAxiosRequestConfig} from 'axios';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import type {ApiError} from '@/types/api';
import type {AuthToken, Session} from '@/types/models';

import {
  apiClient,
  get,
  getFreshAccessToken,
  setUnauthorizedHandler,
  toVisibleErrors,
} from './api-client';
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

  it('keeps the session when the refresh cannot reach the server, and says so', async () => {
    storeSession('old-access', 60 * MINUTE_MS);
    serve('never', config => {
      throw new AxiosError('Network Error', 'ERR_NETWORK', config);
    });

    // Not the AUTH_002, which every screen hides: the user would see nothing.
    await expect(get('/devices/list')).rejects.toEqual([
      {code: 'SYS_001', message: 'Could not reach the server.'},
    ]);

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

  describe('across tabs (R-007)', () => {
    /** Stands in for another tab: it rotated the tokens while this one waited. */
    function otherTabRefreshed(): void {
      setItem(STORAGE_KEYS.AUTH_TOKEN, 'tab-b-access');
      setItem(
        STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT,
        new Date(Date.now() + 15 * MINUTE_MS).toISOString(),
      );
      setItem(STORAGE_KEYS.REFRESH_TOKEN, 'tab-b-refresh');
    }

    /** Web Locks whose holder, before granting, lets `before` run as the other tab. */
    function locksGranting(before: () => void): void {
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: {
          request: async (
            _name: string,
            _options: LockOptions,
            callback: () => Promise<unknown>,
          ) => {
            before();
            return callback();
          },
        },
      });
    }

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'locks');
    });

    it('uses the tokens another tab rotated instead of spending the old refresh token', async () => {
      storeSession('old-access', MINUTE_MS / 2);
      locksGranting(otherTabRefreshed);
      serve('tab-b-access', config => reply(config, 401, [INVALID]));

      await expect(get('/devices/list')).resolves.toEqual({ok: true});

      expect(refreshBodies).toEqual([]);
      expect(bearers).toEqual(['Bearer tab-b-access']);
      expect(ended).not.toHaveBeenCalled();
    });

    it('ends the session when another tab ended it while this one waited', async () => {
      storeSession('old-access', MINUTE_MS / 2);
      locksGranting(() => window.localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN));
      serve('never', config => reply(config, 200, issued('new-access')));

      await expect(getFreshAccessToken()).resolves.toBeNull();

      expect(refreshBodies).toEqual([]);
      expect(ended).toHaveBeenCalledTimes(1);
    });

    it('replays an AUTH_002 with the token another tab already renewed', async () => {
      storeSession('old-access', 60 * MINUTE_MS);
      serve('tab-b-access', config => reply(config, 401, [INVALID]));
      const adapter = apiClient.defaults.adapter;
      apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        // The first request left with the old token; tab B renews before it is answered.
        if (bearers.length === 0) {
          otherTabRefreshed();
        }
        return (adapter as (c: InternalAxiosRequestConfig) => Promise<AxiosResponse>)(config);
      };

      await expect(get('/devices/list')).resolves.toEqual({ok: true});

      expect(bearers).toEqual(['Bearer old-access', 'Bearer tab-b-access']);
      expect(refreshBodies).toEqual([]);
      expect(ended).not.toHaveBeenCalled();
    });

    /** Stands in for another tab signing out: what `clearSession` removes. */
    function otherTabSignedOut(): void {
      window.localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
      window.localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT);
      window.localStorage.removeItem(STORAGE_KEYS.REFRESH_TOKEN);
      window.localStorage.removeItem(STORAGE_KEYS.SESSION);
    }

    /** Stands in for another tab signing in as a different user. */
    function otherUserSignedIn(): void {
      otherTabRefreshed();
      setJson(STORAGE_KEYS.SESSION, {
        user_id: 'user-2',
        email: 'other@example.com',
        expires_at: NEXT_WEEK,
      } satisfies Session);
    }

    it('does not write rotated tokens back over a sign-out made during the refresh', async () => {
      storeSession('old-access', MINUTE_MS / 2);
      serve('never', config => {
        otherTabSignedOut();
        return reply(config, 200, issued('new-access', 'refresh-2'));
      });

      await expect(getFreshAccessToken()).resolves.toBeNull();

      expect(refreshBodies).toEqual([{refresh_token: 'refresh-1'}]);
      expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBeNull();
      expect(getItem(STORAGE_KEYS.REFRESH_TOKEN)).toBeNull();
      expect(ended).toHaveBeenCalledTimes(1);
    });

    it('does not let a refusal of the old session end the one signed in meanwhile', async () => {
      storeSession('old-access', MINUTE_MS / 2);
      serve('tab-b-access', config => {
        otherUserSignedIn();
        return reply(config, 401, [INVALID]);
      });

      const thrown: unknown = await get('/devices/list').catch((error: unknown) => error);

      // Made on user-1's screen, so never sent with user-2's token, and silent.
      expect(thrown).toEqual([expect.objectContaining({code: 'AUTH_003'})]);
      expect(toVisibleErrors(thrown)).toEqual([]);
      expect(bearers).toEqual([]);
      expect(ended).not.toHaveBeenCalled();
      expect(getItem(STORAGE_KEYS.REFRESH_TOKEN)).toBe('tab-b-refresh');
      expect(getJson<Session>(STORAGE_KEYS.SESSION)?.user_id).toBe('user-2');
    });

    it('does not replay a request under a user who signed in after it was sent', async () => {
      storeSession('old-access', 60 * MINUTE_MS);
      serve('tab-b-access', config => reply(config, 200, issued('new-access')));
      const adapter = apiClient.defaults.adapter;
      apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        if (bearers.length === 0) {
          otherUserSignedIn();
        }
        return (adapter as (c: InternalAxiosRequestConfig) => Promise<AxiosResponse>)(config);
      };

      await expect(get('/devices/list')).rejects.toEqual([EXPIRED]);

      expect(bearers).toEqual(['Bearer old-access']);
      expect(refreshBodies).toEqual([]);
      expect(ended).not.toHaveBeenCalled();
      expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('tab-b-access');
    });

    it('does not take another user\'s sign-in, while waiting for the lock, as its own refresh', async () => {
      storeSession('old-access', 60 * MINUTE_MS);
      locksGranting(otherUserSignedIn);
      serve('tab-b-access', config => reply(config, 200, issued('new-access')));

      await expect(get('/devices/list')).rejects.toEqual([EXPIRED]);

      expect(bearers).toEqual(['Bearer old-access']);
      expect(refreshBodies).toEqual([]);
      expect(ended).not.toHaveBeenCalled();
      expect(getJson<Session>(STORAGE_KEYS.SESSION)?.user_id).toBe('user-2');
    });

    it('never sends a request whose proactive refresh was superseded by another user', async () => {
      storeSession('old-access', MINUTE_MS / 2);
      locksGranting(otherUserSignedIn);
      serve('tab-b-access', config => reply(config, 200, issued('new-access')));

      const thrown: unknown = await get('/devices/list').catch((error: unknown) => error);

      expect(toVisibleErrors(thrown)).toEqual([]);
      expect(bearers).toEqual([]);
      expect(refreshBodies).toEqual([]);
      expect(ended).not.toHaveBeenCalled();
      expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('tab-b-access');
      expect(getJson<Session>(STORAGE_KEYS.SESSION)?.user_id).toBe('user-2');
    });

    it('does not end a new user\'s session over an AUTH_003 answering the old one', async () => {
      storeSession('old-access', 60 * MINUTE_MS);
      apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        otherUserSignedIn();
        return reply(config, 401, [INVALID]);
      };

      await expect(get('/devices/list')).rejects.toEqual([INVALID]);

      expect(ended).not.toHaveBeenCalled();
      expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('tab-b-access');
    });

    it('still refreshes itself when no other tab did', async () => {
      storeSession('old-access', MINUTE_MS / 2);
      locksGranting(() => undefined);
      serve('new-access', config => reply(config, 200, issued('new-access', 'refresh-2')));

      await get('/devices/list');

      expect(refreshBodies).toEqual([{refresh_token: 'refresh-1'}]);
      expect(getItem(STORAGE_KEYS.REFRESH_TOKEN)).toBe('refresh-2');
    });
  });
});
