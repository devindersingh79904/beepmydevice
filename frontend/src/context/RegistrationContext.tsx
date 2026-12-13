/**
 * This phone's own registration state, for screens that need it: whether it
 * still needs an invite, why it may not be reachable (location, notifications,
 * Android pausing the app, Do Not Disturb)
 * and the calls that fix or move it (redeem an invite, claim this WiFi, register
 * afresh after leaving a network).
 */

import {createContext} from 'react';

import type {UseDeviceRegistrationResult} from '@hooks/useDeviceRegistration';
import type {UsePushNotificationsResult} from '@hooks/usePushNotifications';

export type RegistrationContextValue = Pick<
  UseDeviceRegistrationResult,
  | 'deviceId'
  | 'needsInvite'
  | 'locationIssue'
  | 'fixLocation'
  | 'joinWithCode'
  | 'claimThisWifi'
  | 'reregister'
  | 'isNetworkAdmin'
> & {
  notificationStatus: UsePushNotificationsResult['status'];
} & Pick<
    UsePushNotificationsResult,
    'fixNotifications' | 'deliveryChecks' | 'fixPausing' | 'allowDnd'
  >;

export const RegistrationContext = createContext<
  RegistrationContextValue | undefined
>(undefined);
