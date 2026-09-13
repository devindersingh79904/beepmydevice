/**
 * Root component. ErrorProvider is outermost so session-restore failures can
 * render; DeviceProvider is innermost because it needs auth.
 */

import React from 'react';
import {StatusBar} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {AuthProvider} from '@context/AuthContext';
import {DeviceProvider} from '@context/DeviceContext';
import {ErrorProvider} from '@context/ErrorContext';
import {useAuth} from '@hooks/useAuth';
import {useDeviceRegistration} from '@hooks/useDeviceRegistration';
import {usePushNotifications} from '@hooks/usePushNotifications';
import {RootNavigator} from '@/navigation/RootNavigator';
import {colors} from '@styles/theme';

/** This-device hooks, which must run inside the providers. */
function DeviceSession(): React.JSX.Element {
  const {pushToken, isReady} = usePushNotifications();
  const {user, isLoading: isAuthLoading} = useAuth();
  useDeviceRegistration(
    pushToken,
    isReady,
    user?.user_id ?? null,
    !isAuthLoading,
  );
  return <RootNavigator />;
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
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
