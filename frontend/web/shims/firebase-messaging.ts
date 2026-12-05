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

/** Stands in for the native instance; the modular calls below ignore it. */
type Messaging = Record<string, never>;

const noop: Unsubscribe = () => undefined;

export const getMessaging = (): Messaging => ({});

/** Empty, not fake: a fake token would register an unreachable device. */
export const getToken = async (_messaging: Messaging): Promise<string> => {
  logger.warn('Push is not available in a browser build; no token minted');
  return '';
};

export const deleteToken = async (_messaging: Messaging): Promise<void> => undefined;

export const requestPermission = async (_messaging: Messaging): Promise<number> =>
  AuthorizationStatus.DENIED;

export const hasPermission = async (_messaging: Messaging): Promise<number> =>
  AuthorizationStatus.DENIED;

export const onTokenRefresh = (_messaging: Messaging): Unsubscribe => noop;

export const onMessage = (_messaging: Messaging): Unsubscribe => noop;

export const setBackgroundMessageHandler = (_messaging: Messaging): void => undefined;
