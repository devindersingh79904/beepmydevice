/**
 * This phone's own registration state, for screens that need it: whether it
 * still needs an invite, and the call that redeems one.
 */

import {createContext} from 'react';

import type {UseDeviceRegistrationResult} from '@hooks/useDeviceRegistration';

export type RegistrationContextValue = Pick<
  UseDeviceRegistrationResult,
  'needsInvite' | 'needsLocationPermission' | 'joinWithCode'
>;

export const RegistrationContext = createContext<
  RegistrationContextValue | undefined
>(undefined);
