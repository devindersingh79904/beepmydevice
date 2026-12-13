/**
 * The ringing alert. Every alert push is data-only, and the app posts the
 * notification itself in every app state: from `onMessage` in the foreground
 * and from the background handler registered in index.js otherwise, so the
 * three look and sound the same (REL-012). The notification repeats its sound
 * until stopped or `ALERT_RING_TIMEOUT_MS` (REL-013); see AlertAlarm.kt.
 *
 * If this JS never runs (a failed or slow headless start), Android rings the
 * alert natively after a short wait (AlertMessagingService.kt, REL-027). The
 * `alertKey` passed to the native module claims the alert first, so whichever
 * path gets there first rings and the other does nothing.
 */

import {NativeModules} from 'react-native';
import type {RemoteMessage} from '@react-native-firebase/messaging';

import {ALERT_STRINGS} from '@/constants/strings';
import {
  ALERT_DATA_ALERT_ID,
  ALERT_MESSAGE_TYPE,
  ALERT_RING_TIMEOUT_MS,
} from '@utils/constants';
import {getLogger} from '@utils/logger';

const logger = getLogger('alarm');

/**
 * Which channel sound an alert gets; AlertChannels.Sound keys in Kotlin.
 * `alarm` plays on the alarm stream, which the ringer switch does not mute.
 */
export type AlarmSound = 'notification' | 'alarm' | 'silent';

export interface AlarmOptions {
  title: string;
  body: string;
  stopLabel: string;
  timeoutMs: number;
  sound: AlarmSound;
  vibration: boolean;
  /**
   * Dedupes against the native fallback; the same rule as
   * AlertPayload.dedupeKey in Kotlin. Absent when the push has no id at all.
   */
  alertKey?: string;
}

interface AlertAlarmModule {
  show: (options: AlarmOptions) => Promise<boolean>;
  stop: () => Promise<void>;
}

const {AlertAlarm: nativeAlarm} = NativeModules as {
  AlertAlarm?: AlertAlarmModule;
};

type MessageData = RemoteMessage['data'];

function flag(data: MessageData, key: string): string | undefined {
  const value = data?.[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * The owner's preferences, as the backend put them in the push. FCM data
 * values are strings. Sound and vibration are on unless 'false'; ringing
 * through silent mode only when 'true'.
 */
export function soundOf(data: MessageData): AlarmSound {
  if (flag(data, 'sound') === 'false') {
    return 'silent';
  }
  return flag(data, 'alert_on_silent') === 'true' ? 'alarm' : 'notification';
}

export function optionsOf(data: MessageData): AlarmOptions {
  return {
    title: flag(data, 'title') ?? ALERT_STRINGS.FALLBACK_TITLE,
    body: flag(data, 'body') ?? ALERT_STRINGS.FALLBACK_BODY,
    stopLabel: ALERT_STRINGS.STOP,
    timeoutMs: ALERT_RING_TIMEOUT_MS,
    sound: soundOf(data),
    vibration: flag(data, 'vibration') !== 'false',
  };
}

/** The alert id, else the FCM message id: what both ring paths dedupe on. */
export function alertKeyOf(message: RemoteMessage): string | undefined {
  const alertId = flag(message.data, ALERT_DATA_ALERT_ID);
  if (alertId !== undefined && alertId !== '') {
    return alertId;
  }
  return message.messageId === undefined || message.messageId === ''
    ? undefined
    : message.messageId;
}

/** Rings for an alert push and ignores anything else. Never throws. */
export async function presentAlert(message: RemoteMessage): Promise<void> {
  if (message.data?.type !== ALERT_MESSAGE_TYPE) {
    return;
  }
  if (nativeAlarm === undefined) {
    logger.warn('Alert received, but this platform cannot ring');
    return;
  }
  try {
    const alertKey = alertKeyOf(message);
    const options = optionsOf(message.data);
    const isRinging = await nativeAlarm.show(
      alertKey === undefined ? options : {...options, alertKey},
    );
    logger.info(
      isRinging ? 'Alert ringing' : 'Alert dropped: notifications are off',
    );
  } catch (error) {
    logger.error('Could not ring the alert', error);
  }
}

/** Silences a ringing alert; nothing happens when none is ringing. */
export async function stopAlarm(): Promise<void> {
  try {
    await nativeAlarm?.stop();
  } catch (error) {
    logger.warn('Could not stop the alert', {error});
  }
}
