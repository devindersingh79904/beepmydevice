import {useContext} from 'react';

import {
  RegistrationContext,
  type RegistrationContextValue,
} from '@context/RegistrationContext';

export function useRegistration(): RegistrationContextValue {
  const context = useContext(RegistrationContext);
  if (context === undefined) {
    throw new Error('useRegistration must be used inside DeviceSession');
  }
  return context;
}
