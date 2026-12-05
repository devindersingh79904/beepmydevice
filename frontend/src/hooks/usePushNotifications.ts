/** Push notification permission and token lifecycle. */

import {useCallback, useEffect, useState} from 'react';

import * as notificationService from '@services/notification';
import {getLogger} from '@utils/logger';

const logger = getLogger('use-push-notifications');

export interface UsePushNotificationsResult {
  pushToken: string | null;
  hasPermission: boolean;
  isRequesting: boolean;
  /**
   * True once the first permission request settles, either way. Registration
   * waits for it, or one phone registers twice (without and with a token).
   */
  isReady: boolean;
  requestPermission: () => Promise<void>;
}

export function usePushNotifications(): UsePushNotificationsResult {
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [isRequesting, setRequesting] = useState(false);
  const [isReady, setReady] = useState(false);

  const requestPermission = useCallback(async (): Promise<void> => {
    setRequesting(true);
    try {
      const token = await notificationService.requestPermissionAndGetToken();
      setPushToken(token);

      if (token !== null) {
        notificationService.startListening();
      }
    } finally {
      // A denial is an answer too; registration must not stall on it.
      setRequesting(false);
      setReady(true);
    }
  }, []);

  useEffect(() => {
    requestPermission().catch(error =>
      logger.error('Could not set up push notifications', error),
    );
    return (): void => notificationService.stopListening();
  }, [requestPermission]);

  // A stale token fails silently: alerts just stop arriving.
  useEffect(() => {
    return notificationService.onTokenRefresh(token => {
      logger.info('Push token rotated; re-registering');
      setPushToken(token);
    });
  }, []);

  return {
    pushToken,
    hasPermission: pushToken !== null,
    isRequesting,
    isReady,
    requestPermission,
  };
}
