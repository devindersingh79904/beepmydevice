/**
 * Root component. ErrorProvider is outermost so session-restore failures can
 * render; DeviceProvider is innermost because it needs auth.
 */

import React, {useMemo} from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {AuthProvider} from '@context/AuthContext';
import {DeviceProvider} from '@context/DeviceContext';
import {ErrorProvider} from '@context/ErrorContext';
import {
  RegistrationContext,
  type RegistrationContextValue,
} from '@context/RegistrationContext';
import {useAuth} from '@hooks/useAuth';
import {useDeviceRegistration} from '@hooks/useDeviceRegistration';
import {usePushNotifications} from '@hooks/usePushNotifications';
import {RootNavigator} from '@/navigation/RootNavigator';

/** This-device hooks, which must run inside the providers. */
function DeviceSession(): React.JSX.Element {
  const {pushToken, isReady} = usePushNotifications();
  const {user, isLoading: isAuthLoading} = useAuth();
  const {
    needsInvite,
    needsLocationPermission,
    joinWithCode,
    claimThisWifi,
    reregister,
  } = useDeviceRegistration(
    pushToken,
    isReady,
    user?.user_id ?? null,
    !isAuthLoading,
  );
  const registration = useMemo(
    (): RegistrationContextValue => ({
      needsInvite,
      needsLocationPermission,
      joinWithCode,
      claimThisWifi,
      reregister,
    }),
    [
      claimThisWifi,
      joinWithCode,
      needsInvite,
      needsLocationPermission,
      reregister,
    ],
  );
  return (
    <RegistrationContext.Provider value={registration}>
      <RootNavigator />
    </RegistrationContext.Provider>
  );
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <ErrorProvider>
        <AuthProvider>
          <DeviceProvider>
            <DeviceSession />
          </DeviceProvider>
        </AuthProvider>
      </ErrorProvider>
    </SafeAreaProvider>
  );
}
