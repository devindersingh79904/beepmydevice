/**
 * `@react-native-firebase/messaging` on the web. A browser cannot read a
 * BSSID, so it can never be alerted; every call is a no-op.
 */

import {getLogger} from '../../src/utils/logger';

const logger = getLogger('firebase-messaging.web');

/** Matches the native enum. */
export const AuthorizationStatus = {
  NOT_DETERMINED: -1,
  DENIED: 0,
  AUTHORIZED: 1,
  PROVISIONAL: 2,
} as const;

type Unsubscribe = () => void;

const noop: Unsubscribe = () => undefined;

const messagingInstance = {
  /** Empty, not fake: a fake token would register an unreachable device. */
  getToken: async (): Promise<string> => {
    logger.warn('Push is not available in a browser build; no token minted');
    return '';
  },

  requestPermission: async (): Promise<number> => AuthorizationStatus.DENIED,

  onTokenRefresh: (): Unsubscribe => noop,

  onMessage: (): Unsubscribe => noop,

  setBackgroundMessageHandler: (): void => undefined,
};

function messaging(): typeof messagingInstance {
  return messagingInstance;
}

messaging.AuthorizationStatus = AuthorizationStatus;

export default messaging;
