/**
 * Root component. ErrorProvider is outermost so session-restore failures can
 * render; DeviceProvider is innermost because it needs auth. The boundary sits
 * inside the safe area so its fallback can draw.
 */

import React, {useMemo} from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ConfirmDialog} from '@components/ConfirmDialog';
import {ErrorBoundary} from '@components/ErrorBoundary';
import {TERMS_VERSION} from '@/constants/legal';
import {
  DISCLOSURE_STRINGS,
  SETUP_STRINGS,
  UPDATE_STRINGS,
} from '@/constants/strings';
import {AuthProvider} from '@context/AuthContext';
import {ConnectivityProvider} from '@context/ConnectivityContext';
import {ConsentProvider} from '@context/ConsentContext';
import {DeviceProvider} from '@context/DeviceContext';
import {ErrorProvider} from '@context/ErrorContext';
import {
  RegistrationContext,
  type RegistrationContextValue,
} from '@context/RegistrationContext';
import {useAuth} from '@hooks/useAuth';
import {useConsent} from '@hooks/useConsent';
import {
  useDeviceRegistration,
  type UseDeviceRegistrationResult,
} from '@hooks/useDeviceRegistration';
import {
  usePushNotifications,
  type UsePushNotificationsResult,
} from '@hooks/usePushNotifications';
import {useRunSafely} from '@hooks/useRunSafely';
import {useUpdatePrompt} from '@hooks/useUpdatePrompt';
import {RootNavigator} from '@/navigation/RootNavigator';

/**
 * Consent before collection (D11, PLAY-005): current terms accepted -- by the
 * account, or by this install while signed out -- and the location disclosure
 * answered. Until then no permission is asked and nothing leaves the phone.
 */
function useHasConsented(): boolean {
  const {user, isAuthenticated} = useAuth();
  const {hasAcceptedTerms, locationDisclosure} = useConsent();
  const termsAccepted = isAuthenticated
    ? user?.terms_version === TERMS_VERSION
    : hasAcceptedTerms;
  return termsAccepted && locationDisclosure !== 'unanswered';
}

/** What screens may read and call of this phone's registration and push. */
function useRegistrationValue(
  device: UseDeviceRegistrationResult,
  push: UsePushNotificationsResult,
): RegistrationContextValue {
  return useMemo(
    (): RegistrationContextValue => ({
      deviceId: device.deviceId,
      needsInvite: device.needsInvite,
      locationIssue: device.locationIssue,
      fixLocation: device.fixLocation,
      joinWithCode: device.joinWithCode,
      claimThisWifi: device.claimThisWifi,
      reregister: device.reregister,
      isNetworkAdmin: device.isNetworkAdmin,
      notificationStatus: push.status,
      fixNotifications: push.fixNotifications,
      deliveryChecks: push.deliveryChecks,
      fixPausing: push.fixPausing,
      allowDnd: push.allowDnd,
    }),
    [
      device.deviceId,
      device.needsInvite,
      device.locationIssue,
      device.fixLocation,
      device.joinWithCode,
      device.claimThisWifi,
      device.reregister,
      device.isNetworkAdmin,
      push.status,
      push.fixNotifications,
      push.deliveryChecks,
      push.fixPausing,
      push.allowDnd,
    ],
  );
}

/** Shown when the API needs a newer app than this one (PLAY-045). */
function UpdatePrompt(): React.JSX.Element {
  const {isVisible, openStore, dismiss} = useUpdatePrompt();
  return (
    <ConfirmDialog
      visible={isVisible}
      title={UPDATE_STRINGS.TITLE}
      message={UPDATE_STRINGS.MESSAGE}
      confirmLabel={UPDATE_STRINGS.UPDATE}
      cancelLabel={UPDATE_STRINGS.LATER}
      onConfirm={openStore}
      onCancel={dismiss}
    />
  );
}

/** This-device hooks, which must run inside the providers. */
function DeviceSession(): React.JSX.Element {
  const hasConsented = useHasConsented();
  const {user, isLoading: isAuthLoading} = useAuth();
  const userId = user?.user_id ?? null;
  const push = usePushNotifications(hasConsented, userId);
  const device = useDeviceRegistration(
    push.pushToken,
    push.isReady,
    userId,
    !isAuthLoading,
    hasConsented,
  );
  const registration = useRegistrationValue(device, push);
  const runSafely = useRunSafely();
  return (
    <RegistrationContext.Provider value={registration}>
      <RootNavigator />
      {/* Before the first system dialog, never instead of it (PLAY-049). */}
      <ConfirmDialog
        visible={push.needsPrePrompt}
        title={SETUP_STRINGS.NOTIFICATIONS_PREPROMPT_TITLE}
        message={SETUP_STRINGS.NOTIFICATIONS_PREPROMPT_MESSAGE}
        confirmLabel={DISCLOSURE_STRINGS.CONTINUE}
        cancelLabel={DISCLOSURE_STRINGS.NOT_NOW}
        onConfirm={() => runSafely(() => push.answerPrePrompt(true))}
        onCancel={() => runSafely(() => push.answerPrePrompt(false))}
      />
      <UpdatePrompt />
    </RegistrationContext.Provider>
  );
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <ErrorProvider>
          <ConnectivityProvider>
            <ConsentProvider>
              <AuthProvider>
                <DeviceProvider>
                  <DeviceSession />
                </DeviceProvider>
              </AuthProvider>
            </ConsentProvider>
          </ConnectivityProvider>
        </ErrorProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
