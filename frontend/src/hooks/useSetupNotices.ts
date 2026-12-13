/** What stops this phone being found or beeped, as notices with one fix each. */

import {useCallback, useMemo} from 'react';

import type {PermissionNoticeProps} from '@components/PermissionNotice';
import {SETUP_STRINGS as T} from '@/constants/strings';
import type {LocationIssue} from '@hooks/useDeviceRegistration';
import {useRegistration} from '@hooks/useRegistration';
import {useRunSafely} from '@hooks/useRunSafely';

export type SetupNotice = PermissionNoticeProps & {key: string};

const LOCATION_COPY: Record<
  LocationIssue,
  Pick<SetupNotice, 'title' | 'message' | 'actionLabel'>
> = {
  denied: {
    title: T.LOCATION_OFF_TITLE,
    message: T.LOCATION_OFF_MESSAGE,
    actionLabel: T.LOCATION_ALLOW,
  },
  blocked: {
    title: T.LOCATION_OFF_TITLE,
    message: T.LOCATION_BLOCKED_MESSAGE,
    actionLabel: T.OPEN_SETTINGS,
  },
  approximate: {
    title: T.APPROXIMATE_TITLE,
    message: T.APPROXIMATE_MESSAGE,
    actionLabel: T.APPROXIMATE_ALLOW,
  },
  'no-wifi': {
    title: T.NO_WIFI_TITLE,
    message: T.NO_WIFI_MESSAGE,
    actionLabel: T.TRY_AGAIN,
  },
};

export function useSetupNotices(): SetupNotice[] {
  const {
    locationIssue,
    fixLocation,
    notificationStatus,
    fixNotifications,
    deliveryChecks,
    fixPausing,
  } = useRegistration();
  const mayBePaused = deliveryChecks?.mayBePausedWhenUnused === true;
  const runSafely = useRunSafely();
  const run = useCallback(
    (action: () => Promise<void>) => (): void => runSafely(action),
    [runSafely],
  );

  return useMemo((): SetupNotice[] => {
    const notices: SetupNotice[] = [];
    if (locationIssue !== null) {
      notices.push({
        key: 'location',
        ...LOCATION_COPY[locationIssue],
        onAction: run(fixLocation),
      });
    }
    if (notificationStatus === 'denied' || notificationStatus === 'blocked') {
      const isBlocked = notificationStatus === 'blocked';
      notices.push({
        key: 'notifications',
        title: T.NOTIFICATIONS_OFF_TITLE,
        message: isBlocked
          ? T.NOTIFICATIONS_BLOCKED_MESSAGE
          : T.NOTIFICATIONS_OFF_MESSAGE,
        actionLabel: isBlocked ? T.OPEN_SETTINGS : T.NOTIFICATIONS_TURN_ON,
        onAction: run(fixNotifications),
      });
    }
    // Rarely opened, so Android would pause it and stop alerts (REL-014).
    if (mayBePaused) {
      notices.push({
        key: 'pausing',
        title: T.HIBERNATION_TITLE,
        message: T.HIBERNATION_MESSAGE,
        actionLabel: T.OPEN_SETTINGS,
        onAction: run(fixPausing),
      });
    }
    return notices;
  }, [
    fixLocation,
    fixNotifications,
    fixPausing,
    locationIssue,
    mayBePaused,
    notificationStatus,
    run,
  ]);
}
