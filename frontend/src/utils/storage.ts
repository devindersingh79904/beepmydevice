/** Typed AsyncStorage wrapper; failures are logged, never thrown. */

import AsyncStorage from '@react-native-async-storage/async-storage';

import {INSTALL_STORAGE_KEYS, STORAGE_KEYS} from './constants';
import {getLogger} from './logger';

const logger = getLogger('storage');

type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/** Null when absent or unreadable. */
export async function getItem<T>(key: StorageKey): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch (error) {
    logger.error(`Could not read ${key}`, error);
    return null;
  }
}

export async function setItem<T>(key: StorageKey, value: T): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    logger.error(`Could not write ${key}`, error);
  }
}

export async function removeItem(key: StorageKey): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
  } catch (error) {
    logger.error(`Could not remove ${key}`, error);
  }
}

/** Called on logout. Keeps the install's own answers (terms, disclosure). */
export async function clearAll(): Promise<void> {
  try {
    // Not AsyncStorage.clear(), which would also wipe libraries' keys.
    await AsyncStorage.multiRemove(
      Object.values(STORAGE_KEYS).filter(
        key => !INSTALL_STORAGE_KEYS.includes(key),
      ),
    );
  } catch (error) {
    logger.error('Could not clear storage', error);
  }
}
