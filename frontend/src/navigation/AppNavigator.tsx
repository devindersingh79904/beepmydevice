/** Stack shown while signed in: dashboard, device detail, discovered devices, settings, profile, legal, help. */

import React from 'react';
import {createNativeStackNavigator} from '@react-navigation/native-stack';

import type {LegalDocumentId} from '@/constants/legal';

import {DashboardScreen} from '@screens/AppStack/DashboardScreen';
import {DeleteAccountScreen} from '@screens/AppStack/DeleteAccountScreen';
import {DeviceDetailScreen} from '@screens/AppStack/DeviceDetailScreen';
import {DiscoveredScreen} from '@screens/AppStack/DiscoveredScreen';
import {HelpScreen, type HelpTopicId} from '@screens/AppStack/HelpScreen';
import {InviteScreen} from '@screens/AppStack/InviteScreen';
import {MembersScreen} from '@screens/AppStack/MembersScreen';
import {JoinNetworkScreen} from '@screens/AuthStack/JoinNetworkScreen';
import {NotificationSettingsScreen} from '@screens/AppStack/NotificationSettingsScreen';
import {LegalDocumentScreen} from '@screens/AppStack/LegalDocumentScreen';
import {ProfileScreen} from '@screens/AppStack/ProfileScreen';
import {SettingsScreen} from '@screens/AppStack/SettingsScreen';

export type AppStackParamList = {
  Dashboard: undefined;
  DeviceDetail: {deviceId: string};
  /** What scans found on this WiFi (FEAT-007); admin only. */
  Discovered: undefined;
  Settings: undefined;
  NotificationSettings: undefined;
  Profile: undefined;
  Legal: {document: LegalDocumentId};
  Invite: undefined;
  JoinNetwork: undefined;
  Members: undefined;
  DeleteAccount: undefined;
  Help: {topic: HelpTopicId};
};

const Stack = createNativeStackNavigator<AppStackParamList>();

export function AppNavigator(): React.JSX.Element {
  return (
    <Stack.Navigator
      initialRouteName="Dashboard"
      screenOptions={{headerShown: false}}>
      <Stack.Screen name="Dashboard" component={DashboardScreen} />
      <Stack.Screen name="DeviceDetail" component={DeviceDetailScreen} />
      <Stack.Screen name="Discovered" component={DiscoveredScreen} />
      <Stack.Screen name="Settings" component={SettingsScreen} />
      <Stack.Screen
        name="NotificationSettings"
        component={NotificationSettingsScreen}
      />
      <Stack.Screen name="Profile" component={ProfileScreen} />
      <Stack.Screen name="Legal" component={LegalDocumentScreen} />
      <Stack.Screen name="Invite" component={InviteScreen} />
      <Stack.Screen name="JoinNetwork" component={JoinNetworkScreen} />
      <Stack.Screen name="Members" component={MembersScreen} />
      <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
      <Stack.Screen name="Help" component={HelpScreen} />
    </Stack.Navigator>
  );
}
