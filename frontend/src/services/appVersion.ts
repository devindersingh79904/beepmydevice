/**
 * Whether the API needs a newer app than this one (PLAY-045). Device
 * registration reports the server's `min_app_version`; the update prompt
 * listens here. A server that sends none, or a value that is not x.y.z,
 * never prompts.
 */

import {Linking, Platform} from 'react-native';
import DeviceInfo from 'react-native-device-info';

import {
  APP_VERSION,
  PLAY_STORE_APP_URL,
  PLAY_STORE_WEB_URL,
} from '@utils/constants';
import {isVersionBelow} from '@utils/helpers';
import {getLogger} from '@utils/logger';

const logger = getLogger('app-version');

let updateRequired = false;
const listeners = new Set<(required: boolean) => void>();

/** Records the minimum the server reported; absence leaves the last answer. */
export function recordMinimumVersion(minimum: string | null | undefined): void {
  if (typeof minimum !== 'string') {
    return;
  }
  const required = isVersionBelow(APP_VERSION, minimum);
  if (required === updateRequired) {
    return;
  }
  updateRequired = required;
  if (required) {
    logger.warn(`App ${APP_VERSION} is below the minimum ${minimum}`);
  }
  listeners.forEach(listener => listener(required));
}

export function isUpdateRequired(): boolean {
  return updateRequired;
}

export function onUpdateRequiredChange(
  listener: (required: boolean) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The store listing: the Play Store app, else the same page in a browser. */
export async function openStoreListing(): Promise<void> {
  if (Platform.OS !== 'android') {
    // No App Store listing exists yet (iOS has never shipped).
    logger.warn('No store listing for this platform');
    return;
  }
  const appId = DeviceInfo.getBundleId();
  try {
    await Linking.openURL(`${PLAY_STORE_APP_URL}${appId}`);
  } catch (error) {
    logger.warn('Play Store app unavailable; opening the web listing', {
      error,
    });
    await Linking.openURL(`${PLAY_STORE_WEB_URL}${appId}`);
  }
}
