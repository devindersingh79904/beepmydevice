/**
 * FE-008: credentials live in the Keystore/Keychain, and a value an older
 * build left in AsyncStorage moves across once and is deleted.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';

import {KEYCHAIN_SERVICES, STORAGE_KEYS} from '../src/utils/constants';
import * as credentials from '../src/utils/credentials';

const SESSION = {
  token: 'access-1',
  expires_at: '2099-01-01T00:00:00.000Z',
  refresh_token: 'refresh-1',
  refresh_expires_at: '2099-01-08T00:00:00.000Z',
};

const keychain = Keychain as jest.Mocked<typeof Keychain>;

async function legacy(key: string, value: string): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

describe('credentials', () => {
  it('keeps the session in the keychain, device-only, never in AsyncStorage', async () => {
    await credentials.saveSessionTokens(SESSION);

    await expect(credentials.getAccessToken()).resolves.toBe('access-1');
    await expect(credentials.getRefreshToken()).resolves.toBe('refresh-1');
    expect(keychain.setGenericPassword).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringContaining('access-1'),
      expect.objectContaining({
        service: KEYCHAIN_SERVICES.SESSION,
        accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        storage: Keychain.STORAGE_TYPE.AES_GCM_NO_AUTH,
      }),
    );
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });

  it('moves a legacy session out of AsyncStorage once and deletes it', async () => {
    await legacy(STORAGE_KEYS.LEGACY_AUTH_TOKEN, 'old-access');
    await legacy(STORAGE_KEYS.LEGACY_AUTH_TOKEN_EXPIRES_AT, SESSION.expires_at);
    await legacy(STORAGE_KEYS.LEGACY_REFRESH_TOKEN, 'old-refresh');

    await expect(credentials.getAccessToken()).resolves.toBe('old-access');

    for (const key of [
      STORAGE_KEYS.LEGACY_AUTH_TOKEN,
      STORAGE_KEYS.LEGACY_AUTH_TOKEN_EXPIRES_AT,
      STORAGE_KEYS.LEGACY_REFRESH_TOKEN,
    ]) {
      await expect(AsyncStorage.getItem(key)).resolves.toBeNull();
    }
    await expect(credentials.getRefreshToken()).resolves.toBe('old-refresh');
    expect(keychain.setGenericPassword).toHaveBeenCalledTimes(1);
  });

  it('moves a legacy guest device token and deletes it', async () => {
    await legacy(STORAGE_KEYS.LEGACY_DEVICE_TOKEN, 'device-jwt');

    await expect(credentials.getDeviceToken()).resolves.toBe('device-jwt');

    await expect(
      AsyncStorage.getItem(STORAGE_KEYS.LEGACY_DEVICE_TOKEN),
    ).resolves.toBeNull();
    await expect(credentials.getDeviceToken()).resolves.toBe('device-jwt');
  });

  it('clearing also removes a legacy copy a later read would revive', async () => {
    await legacy(STORAGE_KEYS.LEGACY_AUTH_TOKEN, 'old-access');
    await legacy(STORAGE_KEYS.LEGACY_REFRESH_TOKEN, 'old-refresh');
    await legacy(STORAGE_KEYS.LEGACY_DEVICE_TOKEN, 'device-jwt');

    await credentials.clearAllCredentials();

    await expect(credentials.getAccessToken()).resolves.toBeNull();
    await expect(credentials.getDeviceToken()).resolves.toBeNull();
  });

  it('reads as signed out when the keychain cannot be read', async () => {
    await credentials.saveSessionTokens(SESSION);
    keychain.getGenericPassword.mockRejectedValueOnce(new Error('key invalidated'));

    await expect(credentials.getAccessToken()).resolves.toBeNull();
  });

  it('drops a stored session it cannot parse', async () => {
    await Keychain.setGenericPassword('beepmydevice', '{not json', {
      service: KEYCHAIN_SERVICES.SESSION,
    });

    await expect(credentials.getAccessToken()).resolves.toBeNull();
    expect(keychain.resetGenericPassword).toHaveBeenCalledWith({
      service: KEYCHAIN_SERVICES.SESSION,
    });
  });

  it('asks for a refresh only near expiry and only with a refresh token', async () => {
    await expect(credentials.accessTokenNeedsRefresh()).resolves.toBe(false);

    await credentials.saveSessionTokens(SESSION);
    await expect(credentials.accessTokenNeedsRefresh()).resolves.toBe(false);

    await credentials.saveSessionTokens({...SESSION, expires_at: new Date().toISOString()});
    await expect(credentials.accessTokenNeedsRefresh()).resolves.toBe(true);
  });
});
