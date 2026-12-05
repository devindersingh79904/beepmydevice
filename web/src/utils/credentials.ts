/**
 * The one place session tokens are read and written. Mirrors
 * `frontend/src/utils/credentials.ts`, differing only in storage: here
 * localStorage, kept by decision D5.
 */

import type {AuthToken, Session} from '@/types/models';

import {STORAGE_KEYS, TOKEN_REFRESH_LEEWAY_MS} from './constants';
import {getItem, getJson, removeItem, setItem, setJson} from './storage';

/** The token fields of an {@link AuthToken}: what register, login and refresh return. */
export type SessionTokens = Pick<
  AuthToken,
  'token' | 'expires_at' | 'refresh_token' | 'refresh_expires_at'
>;

function present(value: string | null): string | null {
  return value === null || value === '' ? null : value;
}

export function getAccessToken(): string | null {
  return present(getItem(STORAGE_KEYS.AUTH_TOKEN));
}

export function getRefreshToken(): string | null {
  return present(getItem(STORAGE_KEYS.REFRESH_TOKEN));
}

/** Stores new tokens and moves the stored session's expiry with them. */
export function saveSessionTokens(tokens: SessionTokens): void {
  setItem(STORAGE_KEYS.AUTH_TOKEN, tokens.token);
  setItem(STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT, tokens.expires_at);
  setItem(STORAGE_KEYS.REFRESH_TOKEN, tokens.refresh_token);
  const session = getJson<Session>(STORAGE_KEYS.SESSION);
  if (session !== null) {
    setJson(STORAGE_KEYS.SESSION, {...session, expires_at: tokens.refresh_expires_at});
  }
}

export function clearSessionTokens(): void {
  removeItem(STORAGE_KEYS.AUTH_TOKEN);
  removeItem(STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT);
  removeItem(STORAGE_KEYS.REFRESH_TOKEN);
}

/**
 * True when the access token expires within the leeway and a refresh token can
 * renew it. Unknown expiry reads as fresh: the server's AUTH_002 still triggers
 * a refresh.
 */
export function accessTokenNeedsRefresh(): boolean {
  const expiry = Date.parse(getItem(STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT) ?? '');
  if (Number.isNaN(expiry) || expiry - TOKEN_REFRESH_LEEWAY_MS > Date.now()) {
    return false;
  }
  return getRefreshToken() !== null;
}
