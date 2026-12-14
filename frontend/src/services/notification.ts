/** Push notification permission, token, delivery checks and message handlers. */

import {
  Linking,
  NativeModules,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import DeviceInfo from 'react-native-device-info';
import {
  AuthorizationStatus,
  deleteToken,
  getAPNSToken,
  getMessaging,
  getToken,
  hasPermission,
  onMessage,
  onTokenRefresh as onFcmTokenRefresh,
  registerDeviceForRemoteMessages,
  requestPermission,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';

import {handleAlertPush} from '@services/alertReceipt';
import {
  ANDROID_APP_NOTIFICATION_SETTINGS,
  ANDROID_DND_ACCESS_SETTINGS,
  ANDROID_EXTRA_APP_PACKAGE,
  ANDROID_NOTIFICATION_PERMISSION_SDK,
} from '@utils/constants';
import {getLogger} from '@utils/logger';

const logger = getLogger('notification-service');

let foregroundUnsubscribe: (() => void) | null = null;

/**
 * Whether this phone can ring. `blocked` means only the system settings can
 * change it: "don't ask again", app notifications off, or an alert channel off.
 */
export type NotificationStatus = 'granted' | 'denied' | 'blocked';

interface NativeNotificationStatus {
  notificationsEnabled: boolean;
  alertChannelsEnabled: boolean;
  dndAccessGranted: boolean;
  unusedAppRestrictions: boolean;
}

interface NotificationStatusModule {
  getStatus: () => Promise<NativeNotificationStatus>;
  openUnusedAppSettings: () => Promise<void>;
}

/** What else, beyond permission, decides whether an alert rings. */
export interface DeliveryChecks {
  /**
   * Android may pause the app and take back its permissions when it is not
   * opened for months (REL-014); the user can exempt it.
   */
  mayBePausedWhenUnused: boolean;
  /** Do Not Disturb access, without which DND silences even the alarm channel. */
  hasDndAccess: boolean;
}

const {NotificationStatus: nativeStatus} = NativeModules as {
  NotificationStatus?: NotificationStatusModule;
};

function needsRuntimePermission(): boolean {
  // Granted at install before Android 13; asking there fails.
  return (
    Platform.OS === 'android' &&
    Number(Platform.Version) >= ANDROID_NOTIFICATION_PERMISSION_SDK
  );
}

/** App-level switch and the alert channels, which no permission API reports. */
async function areSystemSwitchesOn(): Promise<boolean> {
  if (nativeStatus === undefined) {
    return true;
  }
  const status = await nativeStatus.getStatus();
  return status.notificationsEnabled && status.alertChannelsEnabled;
}

async function getAndroidStatus(): Promise<NotificationStatus> {
  if (
    needsRuntimePermission() &&
    !(await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    ))
  ) {
    return 'denied';
  }
  return (await areSystemSwitchesOn()) ? 'granted' : 'blocked';
}

function fromAuthorization(status: number): NotificationStatus {
  return status === AuthorizationStatus.AUTHORIZED ||
    status === AuthorizationStatus.PROVISIONAL
    ? 'granted'
    : 'denied';
}

/** Never asks; safe on every foreground. */
export async function getNotificationStatus(): Promise<NotificationStatus> {
  try {
    if (Platform.OS === 'android') {
      return await getAndroidStatus();
    }
    return fromAuthorization(await hasPermission(getMessaging()));
  } catch (error) {
    logger.error('Could not read the notification permission', error);
    return 'denied';
  }
}

/**
 * Shows the system dialog where the platform still allows it. Firebase's
 * `requestPermission` returns AUTHORIZED on Android without asking, so
 * Android asks for POST_NOTIFICATIONS itself.
 */
export async function requestNotificationPermission(): Promise<NotificationStatus> {
  try {
    if (Platform.OS !== 'android') {
      return fromAuthorization(await requestPermission(getMessaging()));
    }
    if (needsRuntimePermission()) {
      const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      );
      if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
        return 'blocked';
      }
      if (result !== PermissionsAndroid.RESULTS.GRANTED) {
        return 'denied';
      }
    }
    return (await areSystemSwitchesOn()) ? 'granted' : 'blocked';
  } catch (error) {
    logger.error('Could not request the notification permission', error);
    return 'denied';
  }
}

/** This app's page in the system notification settings. */
export async function openNotificationSettings(): Promise<void> {
  try {
    if (Platform.OS === 'android') {
      await Linking.sendIntent(ANDROID_APP_NOTIFICATION_SETTINGS, [
        {key: ANDROID_EXTRA_APP_PACKAGE, value: DeviceInfo.getBundleId()},
      ]);
      return;
    }
    await Linking.openSettings();
  } catch (error) {
    logger.warn('Could not open the notification settings', {error});
    await Linking.openSettings();
  }
}

/** Null when it cannot be had: the device still registers but cannot ring. */
export async function getPushToken(): Promise<string | null> {
  try {
    const messaging = getMessaging();
    if (Platform.OS === 'ios') {
      // Backend pushes to APNs directly, so iOS must send the APNs hex token.
      await registerDeviceForRemoteMessages(messaging);
      return await getAPNSToken(messaging);
    }
    return await getToken(messaging);
  } catch (error) {
    logger.error('Could not obtain a push token', error);
    return null;
  }
}

/** Never asks. Null where they do not apply (off Android) or cannot be read. */
export async function getDeliveryChecks(): Promise<DeliveryChecks | null> {
  if (nativeStatus === undefined) {
    return null;
  }
  try {
    const status = await nativeStatus.getStatus();
    return {
      mayBePausedWhenUnused: status.unusedAppRestrictions,
      hasDndAccess: status.dndAccessGranted,
    };
  } catch (error) {
    logger.error('Could not read the delivery checks', error);
    return null;
  }
}

/** Where the user turns off "Pause app activity if unused" for this app. */
export async function openUnusedAppSettings(): Promise<void> {
  try {
    await nativeStatus?.openUnusedAppSettings();
  } catch (error) {
    logger.warn('Could not open the unused-app settings', {error});
    await Linking.openSettings();
  }
}

/** Where the user grants this app Do Not Disturb access. */
export async function openDndAccessSettings(): Promise<void> {
  try {
    await Linking.sendIntent(ANDROID_DND_ACCESS_SETTINGS);
  } catch (error) {
    logger.warn('Could not open the Do Not Disturb settings', {error});
    await Linking.openSettings();
  }
}

/**
 * The handler for alerts that arrive while the app is in the background or
 * killed. Called from index.js before the app registers, as RNFB requires: a
 * killed app is started headless for the message, renders nothing, and only
 * index.js runs (REL-017).
 */
export function registerBackgroundHandler(): void {
  setBackgroundMessageHandler(getMessaging(), handleAlertPush);
}

/** Foreground alerts ring, and are acknowledged, exactly as background ones are. */
export function startListening(): void {
  stopListening();
  foregroundUnsubscribe = onMessage(getMessaging(), handleAlertPush);
}

/** Called when the push token goes away or the app unmounts. */
export function stopListening(): void {
  foregroundUnsubscribe?.();
  foregroundUnsubscribe = null;
}

/**
 * Invalidates this install's push token at Firebase, so nothing sent to it
 * rings this phone again: signing out (REL-015). `getToken` then mints a new
 * one.
 */
export async function deletePushToken(): Promise<void> {
  try {
    await deleteToken(getMessaging());
  } catch (error) {
    logger.error('Could not delete the push token', error);
  }
}

/** A rotated token must reach the backend or alerts silently stop. */
export function onTokenRefresh(callback: (token: string) => void): () => void {
  return onFcmTokenRefresh(getMessaging(), callback);
}
