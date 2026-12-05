/** Push notification setup and the foreground alert reaction. */

import {PermissionsAndroid, Platform, Vibration} from 'react-native';
import {
  AuthorizationStatus,
  getMessaging,
  getToken,
  onMessage,
  onTokenRefresh as onFcmTokenRefresh,
  requestPermission,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';
import type {RemoteMessage} from '@react-native-firebase/messaging';
import Sound from 'react-native-sound';

import {
  ALERT_SOUND_FILE,
  ALERT_VIBRATION_PATTERN,
  ANDROID_NOTIFICATION_PERMISSION_SDK,
} from '@utils/constants';
import {getLogger} from '@utils/logger';

const logger = getLogger('notification-service');

let foregroundUnsubscribe: (() => void) | null = null;
let alertSound: Sound | null = null;

/**
 * Android 13+ POST_NOTIFICATIONS. Firebase's `requestPermission` returns
 * AUTHORIZED on Android without asking, and the OS would drop every alert.
 */
async function ensureAndroidNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }
  if (Number(Platform.Version) < ANDROID_NOTIFICATION_PERMISSION_SDK) {
    // Granted at install before Android 13; asking there fails.
    return true;
  }
  const result = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
  );
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

/** Null when declined: the device still registers but cannot be alerted. */
export async function requestPermissionAndGetToken(): Promise<string | null> {
  try {
    if (!(await ensureAndroidNotificationPermission())) {
      logger.warn(
        'Notification permission denied; this device cannot be alerted',
      );
      return null;
    }

    const status = await requestPermission(getMessaging());
    const granted =
      status === AuthorizationStatus.AUTHORIZED ||
      status === AuthorizationStatus.PROVISIONAL;

    if (!granted) {
      logger.warn(
        'Notification permission denied; this device cannot be alerted',
      );
      return null;
    }

    // An FCM token on iOS too; Firebase forwards through APNs.
    return await getToken(getMessaging());
  } catch (error) {
    logger.error('Could not obtain a push token', error);
    return null;
  }
}

/**
 * Foreground only. In the background the system plays the alert from the
 * notification channel (see AlertChannels.kt).
 */
function ring(style: AlertStyle): void {
  if (style.vibration) {
    Vibration.vibrate(ALERT_VIBRATION_PATTERN);
  }
  if (!style.sound) {
    return;
  }

  // Overrides ducking and the silent switch.
  Sound.setCategory('Playback', false);
  alertSound = new Sound(ALERT_SOUND_FILE, Sound.MAIN_BUNDLE, error => {
    if (error) {
      logger.error('Could not load the alert sound', error);
      return;
    }
    alertSound?.setVolume(1);
    alertSound?.play(() => {
      alertSound?.release();
      alertSound = null;
    });
  });
}

interface AlertStyle {
  sound: boolean;
  vibration: boolean;
}

/** FCM data values are strings; anything but 'false' means on. */
function styleOf(data: RemoteMessage['data']): AlertStyle {
  return {
    sound: data?.sound !== 'false',
    vibration: data?.vibration !== 'false',
  };
}

export function startListening(): void {
  stopListening();

  foregroundUnsubscribe = onMessage(
    getMessaging(),
    async (message: RemoteMessage) => {
      if (message.data?.type === 'alert') {
        logger.info('Alert received');
        ring(styleOf(message.data));
      }
    },
  );

  // Must not ring: Android plays background alerts from the channel. This only
  // acknowledges the message.
  setBackgroundMessageHandler(getMessaging(), async () => undefined);
}

/** Called on logout. */
export function stopListening(): void {
  foregroundUnsubscribe?.();
  foregroundUnsubscribe = null;
  Vibration.cancel();
  alertSound?.release();
  alertSound = null;
}

/** A rotated token must reach the backend or alerts silently stop. */
export function onTokenRefresh(callback: (token: string) => void): () => void {
  return onFcmTokenRefresh(getMessaging(), callback);
}
