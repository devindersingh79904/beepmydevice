/**
 * The one place session tokens are read and written. FE-008 moves them to the
 * Android Keystore / iOS Keychain by changing only this file.
 */

import type {AuthToken} from '@/types/user';

import {STORAGE_KEYS, TOKEN_REFRESH_LEEWAY_MS} from './constants';
import {getItem, removeItem, setItem} from './storage';

/** The token fields of an {@link AuthToken}: what register, login and refresh return. */
export type SessionTokens = Pick<
  AuthToken,
  'token' | 'expires_at' | 'refresh_token' | 'refresh_expires_at'
>;

export async function getAccessToken(): Promise<string | null> {
  return getItem<string>(STORAGE_KEYS.AUTH_TOKEN);
}

export async function getRefreshToken(): Promise<string | null> {
  return getItem<string>(STORAGE_KEYS.REFRESH_TOKEN);
}

export async function saveSessionTokens(tokens: SessionTokens): Promise<void> {
  await setItem(STORAGE_KEYS.AUTH_TOKEN, tokens.token);
  await setItem(STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT, tokens.expires_at);
  await setItem(STORAGE_KEYS.REFRESH_TOKEN, tokens.refresh_token);
}

export async function clearSessionTokens(): Promise<void> {
  await removeItem(STORAGE_KEYS.AUTH_TOKEN);
  await removeItem(STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT);
  await removeItem(STORAGE_KEYS.REFRESH_TOKEN);
}

/**
 * True when the access token expires within the leeway and a refresh token
 * can renew it. Unknown expiry reads as fresh: the server's AUTH_002 still
 * triggers a refresh.
 */
export async function accessTokenNeedsRefresh(): Promise<boolean> {
  const expiresAt = await getItem<string>(STORAGE_KEYS.AUTH_TOKEN_EXPIRES_AT);
  const expiry = expiresAt === null ? Number.NaN : Date.parse(expiresAt);
  if (Number.isNaN(expiry) || expiry - TOKEN_REFRESH_LEEWAY_MS > Date.now()) {
    return false;
  }
  return (await getRefreshToken()) !== null;
}
