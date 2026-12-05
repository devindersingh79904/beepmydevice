/**
 * Stack shown while signed out. Includes the legal documents so they can be
 * read before agreeing to them at sign-up.
 */

import React from 'react';
import {createNativeStackNavigator} from '@react-navigation/native-stack';

import type {LegalDocumentId} from '@/constants/legal';

import {LegalDocumentScreen} from '@screens/AppStack/LegalDocumentScreen';
import {ForgotPasswordScreen} from '@screens/AuthStack/ForgotPasswordScreen';
import {JoinNetworkScreen} from '@screens/AuthStack/JoinNetworkScreen';
import {LoginScreen} from '@screens/AuthStack/LoginScreen';
import {RegisterScreen} from '@screens/AuthStack/RegisterScreen';
import {SplashScreen} from '@screens/AuthStack/SplashScreen';

export type AuthStackParamList = {
  Splash: undefined;
  Login: undefined;
  Register: undefined;
  ForgotPassword: undefined;
  Legal: {document: LegalDocumentId};
  JoinNetwork: undefined;
};

const Stack = createNativeStackNavigator<AuthStackParamList>();

export function AuthNavigator(): React.JSX.Element {
  return (
    <Stack.Navigator
      initialRouteName="Login"
      screenOptions={{headerShown: false}}>
      <Stack.Screen name="Splash" component={SplashScreen} />
      <Stack.Screen name="Login" component={LoginScreen} />
      <Stack.Screen name="Register" component={RegisterScreen} />
      <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
      <Stack.Screen name="Legal" component={LegalDocumentScreen} />
      <Stack.Screen name="JoinNetwork" component={JoinNetworkScreen} />
    </Stack.Navigator>
  );
}
