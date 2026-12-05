/**
 * The one place credentials are read and written: the session (access token,
 * its expiry, refresh token) and a guest's device token. They live in the
 * Android Keystore / iOS Keychain through react-native-keychain (FE-008), not
 * in AsyncStorage, whose files any root shell or file-read bug can open.
 *
 * Builds before FE-008 kept them in AsyncStorage. The first read that finds
 * nothing in the Keystore moves any value left there across and deletes it, so
 * an update keeps the user signed in and leaves no plaintext copy behind.
 *
 * Failures are logged, never thrown, like `storage.ts`: an unreadable entry
 * reads as signed out, and the user signs in again.
 */

import * as Keychain from 'react-native-keychain';

import type {AuthToken} from '@/types/user';

import {
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_SERVICES,
  STORAGE_KEYS,
  TOKEN_REFRESH_LEEWAY_MS,
} from './constants';
import {getLogger} from './logger';
import {getItem, removeItem} from './storage';

const logger = getLogger('credentials');

/** The token fields of an {@link AuthToken}: what register, login and refresh return. */
export type SessionTokens = Pick<
  AuthToken,
  'token' | 'expires_at' | 'refresh_token' | 'refresh_expires_at'
>;

/** What is kept of a session; `refresh_expires_at` is the server's to enforce. */
type StoredSession = Pick<SessionTokens, 'token' | 'expires_at' | 'refresh_token'>;

type KeychainService = (typeof KEYCHAIN_SERVICES)[keyof typeof KEYCHAIN_SERVICES];

const KEYCHAIN_OPTIONS = {
  // Readable after the first unlock since boot, so a background task can
  // still authenticate; never synced to iCloud or restored to another device.
  accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  // A Keystore AES key with no user-authentication prompt: the app reads the
  // token on every request, with nobody there to unlock it.
  storage: Keychain.STORAGE_TYPE.AES_GCM_NO_AUTH,
} as const;

async function readSecret(service: KeychainService): Promise<string | null> {
  try {
    const entry = await Keychain.getGenericPassword({service});
    return entry === false ? null : entry.password;
  } catch (error) {
    logger.error(`Could not read ${service} from the keychain`, error);
    return null;
  }
}

async function writeSecret(service: KeychainService, secret: string): Promise<void> {
  try {
    await Keychain.setGenericPassword(KEYCHAIN_ACCOUNT, secret, {
      ...KEYCHAIN_OPTIONS,
      service,
    });
  } catch (error) {
    logger.error(`Could not write ${service} to the keychain`, error);
  }
}

async function removeSecret(service: KeychainService): Promise<void> {
  try {
    await Keychain.resetGenericPassword({service});
  } catch (error) {
    logger.error(`Could not remove ${service} from the keychain`, error);
  }
}

async function removeLegacySession(): Promise<void> {
  await removeItem(STORAGE_KEYS.LEGACY_AUTH_TOKEN);
  await removeItem(STORAGE_KEYS.LEGACY_AUTH_TOKEN_EXPIRES_AT);
  await removeItem(STORAGE_KEYS.LEGACY_REFRESH_TOKEN);
}

/** Moves a pre-FE-008 session out of AsyncStorage, once; null when there is none. */
async function migrateLegacySession(): Promise<StoredSession | null> {
  const token = await getItem<string>(STORAGE_KEYS.LEGACY_AUTH_TOKEN);
  const expiresAt = await getItem<string>(STORAGE_KEYS.LEGACY_AUTH_TOKEN_EXPIRES_AT);
  const refreshToken = await getItem<string>(STORAGE_KEYS.LEGACY_REFRESH_TOKEN);
  await removeLegacySession();
  if (token === null || refreshToken === null) {
    return null;
  }
  const session = {token, expires_at: expiresAt ?? '', refresh_token: refreshToken};
  await writeSecret(KEYCHAIN_SERVICES.SESSION, JSON.stringify(session));
  logger.info('Moved the session from AsyncStorage to the keychain');
  return session;
}

async function readSession(): Promise<StoredSession | null> {
  const raw = await readSecret(KEYCHAIN_SERVICES.SESSION);
  if (raw === null) {
    return migrateLegacySession();
  }
  try {
    return JSON.parse(raw) as StoredSession;
  } catch (error) {
    logger.error('The stored session is unreadable; dropping it', error);
    await removeSecret(KEYCHAIN_SERVICES.SESSION);
    return null;
  }
}

export async function getAccessToken(): Promise<string | null> {
  return (await readSession())?.token ?? null;
}

export async function getRefreshToken(): Promise<string | null> {
  return (await readSession())?.refresh_token ?? null;
}

export async function saveSessionTokens(tokens: SessionTokens): Promise<void> {
  const session: StoredSession = {
    token: tokens.token,
    expires_at: tokens.expires_at,
    refresh_token: tokens.refresh_token,
  };
  await writeSecret(KEYCHAIN_SERVICES.SESSION, JSON.stringify(session));
}

/** Also drops a legacy copy not yet migrated, which a later read would revive. */
export async function clearSessionTokens(): Promise<void> {
  await removeSecret(KEYCHAIN_SERVICES.SESSION);
  await removeLegacySession();
}

/**
 * True when the access token expires within the leeway and a refresh token
 * can renew it. Unknown expiry reads as fresh: the server's AUTH_002 still
 * triggers a refresh.
 */
export async function accessTokenNeedsRefresh(): Promise<boolean> {
  const session = await readSession();
  const expiry = session === null ? Number.NaN : Date.parse(session.expires_at);
  if (Number.isNaN(expiry) || expiry - TOKEN_REFRESH_LEEWAY_MS > Date.now()) {
    return false;
  }
  return session !== null;
}

/**
 * A guest's heartbeat credential. Kept apart from the session so that a guest
 * registration can never overwrite a signed-in one (FE-002).
 */
export async function getDeviceToken(): Promise<string | null> {
  const token = await readSecret(KEYCHAIN_SERVICES.DEVICE_TOKEN);
  if (token !== null) {
    return token;
  }
  const legacy = await getItem<string>(STORAGE_KEYS.LEGACY_DEVICE_TOKEN);
  if (legacy === null) {
    return null;
  }
  await removeItem(STORAGE_KEYS.LEGACY_DEVICE_TOKEN);
  await writeSecret(KEYCHAIN_SERVICES.DEVICE_TOKEN, legacy);
  logger.info('Moved the device token from AsyncStorage to the keychain');
  return legacy;
}

export async function saveDeviceToken(token: string): Promise<void> {
  await writeSecret(KEYCHAIN_SERVICES.DEVICE_TOKEN, token);
}

export async function clearDeviceToken(): Promise<void> {
  await removeSecret(KEYCHAIN_SERVICES.DEVICE_TOKEN);
  await removeItem(STORAGE_KEYS.LEGACY_DEVICE_TOKEN);
}

/** Sign-out and account deletion: no credential of any kind survives. */
export async function clearAllCredentials(): Promise<void> {
  await clearSessionTokens();
  await clearDeviceToken();
}
