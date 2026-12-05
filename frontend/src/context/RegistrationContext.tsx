/**
 * This phone's own registration state, for screens that need it: whether it
 * still needs an invite, and the calls that move it (redeem an invite, claim
 * this WiFi, register afresh after leaving a network).
 */

import {createContext} from 'react';

import type {UseDeviceRegistrationResult} from '@hooks/useDeviceRegistration';

export type RegistrationContextValue = Pick<
  UseDeviceRegistrationResult,
  | 'needsInvite'
  | 'needsLocationPermission'
  | 'joinWithCode'
  | 'claimThisWifi'
  | 'reregister'
>;

export const RegistrationContext = createContext<
  RegistrationContextValue | undefined
>(undefined);
