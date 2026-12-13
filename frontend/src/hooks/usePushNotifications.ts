/** Push notification permission, token and listener lifecycle. */

import React, {useCallback, useEffect, useRef, useState} from 'react';

import {useAppActive} from '@hooks/useAppActive';
import {stopAlarm} from '@services/alarm';
import * as notificationService from '@services/notification';
import type {DeliveryChecks, NotificationStatus} from '@services/notification';
import {STORAGE_KEYS} from '@utils/constants';
import {getLogger} from '@utils/logger';
import {getItem, setItem} from '@utils/storage';

const logger = getLogger('use-push-notifications');

export interface UsePushNotificationsResult {
  pushToken: string | null;
  /** Null until checked; nothing is checked before consent. */
  status: NotificationStatus | null;
  /**
   * True once the first check settles, either way. Registration waits for it,
   * or one phone registers twice (without and with a token).
   */
  isReady: boolean;
  /** The one-line explanation before the first system dialog is due. */
  needsPrePrompt: boolean;
  /** The explanation's answer: ask the system now, or leave it for later. */
  answerPrePrompt: (proceed: boolean) => Promise<void>;
  /** Asks again where Android still allows it, else opens the settings. */
  fixNotifications: () => Promise<void>;
  /** Null until checked, or where they do not apply; rechecked on return. */
  deliveryChecks: DeliveryChecks | null;
  /** Opens the setting that stops Android pausing the app when unused. */
  fixPausing: () => Promise<void>;
  /** Opens the setting that grants Do Not Disturb access. */
  allowDnd: () => Promise<void>;
}

interface PermissionState {
  pushToken: string | null;
  setPushToken: (token: string | null) => void;
  status: NotificationStatus | null;
  deliveryChecks: DeliveryChecks | null;
  setDeliveryChecks: (checks: DeliveryChecks | null) => void;
  /** Android said "don't ask again"; remembered across launches (PLAY-049). */
  isBlocked: React.MutableRefObject<boolean>;
  adopt: (next: NotificationStatus) => Promise<void>;
  recheck: () => Promise<void>;
}

function usePermissionState(): PermissionState {
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [status, setStatus] = useState<NotificationStatus | null>(null);
  const [deliveryChecks, setDeliveryChecks] = useState<DeliveryChecks | null>(
    null,
  );
  const isBlocked = useRef(false);

  /**
   * Records a status and, once granted, sends the token on its way. A check
   * cannot tell "don't ask again" from "not asked yet", so a blocked answer is
   * remembered, across launches, until the permission is granted (PLAY-049).
   */
  const adopt = useCallback(async (next: NotificationStatus): Promise<void> => {
    // A ref, read after every await: the recheck on return from the system
    // dialog races the request's own answer.
    const isBlockedNow = next === 'blocked';
    if (next !== 'denied' && isBlockedNow !== isBlocked.current) {
      isBlocked.current = isBlockedNow;
      await setItem(STORAGE_KEYS.NOTIFICATIONS_BLOCKED, isBlockedNow);
    }
    setStatus(next === 'denied' && isBlocked.current ? 'blocked' : next);
    if (next === 'granted') {
      setPushToken(await notificationService.getPushToken());
    }
  }, []);

  const recheck = useCallback(async (): Promise<void> => {
    await adopt(await notificationService.getNotificationStatus());
    setDeliveryChecks(await notificationService.getDeliveryChecks());
  }, [adopt]);

  return {
    pushToken,
    setPushToken,
    status,
    deliveryChecks,
    setDeliveryChecks,
    isBlocked,
    adopt,
    recheck,
  };
}

/**
 * Offered once, right after consent, explained first; afterwards only on
 * request. Ready once settled, or the pre-prompt answered.
 */
function useFirstAsk(
  enabled: boolean,
  permission: PermissionState,
): Pick<
  UsePushNotificationsResult,
  'isReady' | 'needsPrePrompt' | 'answerPrePrompt'
> {
  const [isReady, setReady] = useState(false);
  const [needsPrePrompt, setNeedsPrePrompt] = useState(false);
  const {adopt, isBlocked, setDeliveryChecks} = permission;

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const setUp = async (): Promise<void> => {
      setDeliveryChecks(await notificationService.getDeliveryChecks());
      isBlocked.current =
        (await getItem<boolean>(STORAGE_KEYS.NOTIFICATIONS_BLOCKED)) === true;
      const current = await notificationService.getNotificationStatus();
      const wasAsked = await getItem<boolean>(STORAGE_KEYS.NOTIFICATIONS_ASKED);
      if (current === 'denied' && wasAsked !== true) {
        setNeedsPrePrompt(true);
        return;
      }
      await adopt(current);
      setReady(true);
    };
    setUp().catch(error => {
      logger.error('Could not set up push notifications', error);
      setReady(true);
    });
  }, [enabled, adopt, isBlocked, setDeliveryChecks]);

  const answerPrePrompt = useCallback(
    async (proceed: boolean): Promise<void> => {
      setNeedsPrePrompt(false);
      await setItem(STORAGE_KEYS.NOTIFICATIONS_ASKED, true);
      try {
        await adopt(
          proceed
            ? await notificationService.requestNotificationPermission()
            : 'denied',
        );
      } finally {
        setReady(true);
      }
    },
    [adopt],
  );

  return {isReady, needsPrePrompt, answerPrePrompt};
}

/**
 * The row keeps its install id; the server clears its token on logout and
 * this kills the token itself, which also covers a session the server ended.
 * A fresh one is fetched for the next sign-in.
 */
function useRotateOnSignOut(
  userId: string | null,
  enabled: boolean,
  permission: PermissionState,
): void {
  const {setPushToken, recheck} = permission;
  const previousUserId = useRef(userId);
  useEffect(() => {
    const wasSignedIn = previousUserId.current !== null;
    previousUserId.current = userId;
    if (!wasSignedIn || userId !== null) {
      return;
    }
    const rotate = async (): Promise<void> => {
      setPushToken(null);
      await notificationService.deletePushToken();
      if (enabled) {
        await recheck();
      }
    };
    rotate().catch(error =>
      logger.error('Could not replace the push token', error),
    );
  }, [userId, enabled, recheck, setPushToken]);
}

/** Foreground listening and token rotation, both tied to the token. */
function useTokenListeners(permission: PermissionState): void {
  const {pushToken, setPushToken} = permission;
  // Tied to the token, not the session, so signing in or out never leaves an
  // open app deaf to an alert (REL-005).
  useEffect(() => {
    if (pushToken === null) {
      return;
    }
    notificationService.startListening();
    return (): void => notificationService.stopListening();
  }, [pushToken]);

  // A stale token fails silently: alerts just stop arriving.
  useEffect(() => {
    return notificationService.onTokenRefresh(token => {
      logger.info('Push token rotated; re-registering');
      setPushToken(token);
    });
  }, [setPushToken]);
}

/**
 * @param enabled - Consent is given. Before it nothing is asked for and no
 *   token is fetched, so nothing reaches Google either (PLAY-029).
 * @param userId - The signed-in account. Signing out deletes the push token,
 *   so this phone stops ringing for that account (REL-015).
 */
export function usePushNotifications(
  enabled: boolean,
  userId: string | null,
): UsePushNotificationsResult {
  const permission = usePermissionState();
  const {status, adopt, recheck} = permission;
  const firstAsk = useFirstAsk(enabled, permission);

  // Opening the app means the phone was found: stop any ringing alert.
  useAppActive(
    useCallback((): void => {
      stopAlarm().catch(error =>
        logger.error('Could not stop the alert', error),
      );
      if (enabled) {
        recheck().catch(error =>
          logger.error('Could not recheck notifications', error),
        );
      }
    }, [enabled, recheck]),
  );

  const fixNotifications = useCallback(async (): Promise<void> => {
    if (status === 'blocked') {
      await notificationService.openNotificationSettings();
      return;
    }
    await adopt(await notificationService.requestNotificationPermission());
  }, [adopt, status]);

  useRotateOnSignOut(userId, enabled, permission);
  useTokenListeners(permission);

  return {
    pushToken: permission.pushToken,
    status,
    ...firstAsk,
    fixNotifications,
    deliveryChecks: permission.deliveryChecks,
    fixPausing: notificationService.openUnusedAppSettings,
    allowDnd: notificationService.openDndAccessSettings,
  };
}
