/**
 * Swaps whole stacks, so a logout cannot leave authenticated screens on the
 * back stack, and nothing past consent can be reached before it is given.
 */

import React from 'react';
import {NavigationContainer} from '@react-navigation/native';

import {ErrorBoundary} from '@components/ErrorBoundary';
import {TERMS_VERSION} from '@/constants/legal';
import {SplashScreen} from '@screens/AuthStack/SplashScreen';
import {useAuth} from '@hooks/useAuth';
import {useConsent} from '@hooks/useConsent';
import {useTermsSync} from '@hooks/useTermsSync';

import {AppNavigator} from './AppNavigator';
import {AuthNavigator} from './AuthNavigator';
import {ConsentNavigator, type ConsentStep} from './ConsentNavigator';

/**
 * The consent still owed, if any. Terms are accepted once, where they are first
 * needed (Sign up, or Join network for a guest), so a signed-out install is
 * only stopped here when it accepted an earlier version: a guest owes the
 * update before its phone keeps reporting in, unless it chose to sign in
 * instead. Nothing is collected from an install that has accepted nothing
 * (`useHasConsented` in App.tsx). A signed-in account is asked only when
 * neither it nor this install holds the current version: `useTermsSync`
 * records either one's acceptance on the other. A guest meets the location
 * disclosure on Join network, right before it is needed.
 */
function useConsentStep(): ConsentStep | null {
  const {isAuthenticated, user} = useAuth();
  const {hasStaleTerms, isTermsDeferred, locationDisclosure} = useConsent();
  if (!isAuthenticated) {
    return hasStaleTerms && !isTermsDeferred ? 'TermsAccept' : null;
  }
  if (user?.terms_version !== TERMS_VERSION) {
    return 'TermsAccept';
  }
  return locationDisclosure === 'unanswered' ? 'LocationDisclosure' : null;
}

export function RootNavigator(): React.JSX.Element {
  const {isAuthenticated, isLoading} = useAuth();
  const {isReady} = useConsent();
  const step = useConsentStep();
  const {isSyncing} = useTermsSync();

  // Avoids flashing the login screen at a user who is already signed in, and
  // the terms at one whose acceptance is on its way to the server.
  if (isLoading || !isReady || isSyncing) {
    return <SplashScreen />;
  }

  return (
    <NavigationContainer>
      <ErrorBoundary>
        {step !== null ? (
          <ConsentNavigator step={step} />
        ) : isAuthenticated ? (
          <AppNavigator />
        ) : (
          <AuthNavigator />
        )}
      </ErrorBoundary>
    </NavigationContainer>
  );
}
