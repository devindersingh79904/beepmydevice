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

import {AppNavigator} from './AppNavigator';
import {AuthNavigator} from './AuthNavigator';
import {ConsentNavigator, type ConsentStep} from './ConsentNavigator';

/**
 * The consent still owed, if any. Signed out, only the terms: a guest meets
 * the location disclosure on Join network, right before it is needed.
 */
function useConsentStep(): ConsentStep | null {
  const {isAuthenticated, user} = useAuth();
  const {hasAcceptedTerms, locationDisclosure} = useConsent();
  if (!isAuthenticated) {
    return hasAcceptedTerms ? null : 'TermsAccept';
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

  // Avoids flashing the login screen at a user who is already signed in.
  if (isLoading || !isReady) {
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
