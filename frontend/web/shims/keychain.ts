/**
 * `react-native-keychain` on the web: the page's sessionStorage, which ends
 * with the tab. A browser has no Keystore; this build only reviews the screens
 * (see README.md) and never holds a device token, since it cannot register.
 */

export const ACCESSIBLE = {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly',
} as const;

export const STORAGE_TYPE = {AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth'} as const;

interface Options {
  service?: string;
}

const PREFIX = 'keychain:';

export async function setGenericPassword(
  username: string,
  password: string,
  options?: Options,
): Promise<boolean> {
  sessionStorage.setItem(PREFIX + (options?.service ?? ''), JSON.stringify({username, password}));
  return true;
}

export async function getGenericPassword(
  options?: Options,
): Promise<false | {service: string; username: string; password: string}> {
  const service = options?.service ?? '';
  const raw = sessionStorage.getItem(PREFIX + service);
  if (raw === null) {
    return false;
  }
  const {username, password} = JSON.parse(raw) as {username: string; password: string};
  return {service, username, password};
}

export async function resetGenericPassword(options?: Options): Promise<boolean> {
  sessionStorage.removeItem(PREFIX + (options?.service ?? ''));
  return true;
}
