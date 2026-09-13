/**
 * Swaps whole stacks on `isAuthenticated`, so a logout cannot leave
 * authenticated screens on the back stack.
 */

import React from 'react';
import {NavigationContainer} from '@react-navigation/native';

import {SplashScreen} from '@screens/AuthStack/SplashScreen';
import {useAuth} from '@hooks/useAuth';

import {AppNavigator} from './AppNavigator';
import {AuthNavigator} from './AuthNavigator';

export function RootNavigator(): React.JSX.Element {
  const {isAuthenticated, isLoading} = useAuth();

  // Avoids flashing the login screen at a user who is already signed in.
  if (isLoading) {
    return <SplashScreen />;
  }

  return (
    <NavigationContainer>
      {isAuthenticated ? <AppNavigator /> : <AuthNavigator />}
    </NavigationContainer>
  );
}
