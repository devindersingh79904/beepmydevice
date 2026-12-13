/**
 * Alert receipts (FEAT-004). Every alert push names its alert and the device
 * it was sent to; the app rings, then tells the API the push arrived, so the
 * sender sees "Received" rather than only "handed to Google".
 *
 * Runs in every app state: `handleAlertPush` is the foreground listener and
 * the background handler registered in index.js (a killed app is started
 * headless for it). It goes through the one api-client, which sends the
 * session's token, or a guest's device token when there is no session; the
 * API accepts either for the device the push names.
 */

import type {RemoteMessage} from '@react-native-firebase/messaging';

import {presentAlert} from '@services/alarm';
import {
  ALERT_DATA_ALERT_ID,
  ALERT_DATA_DEVICE_ID,
  ALERT_MESSAGE_TYPE,
  API_ROUTES,
} from '@utils/constants';
import {getLogger} from '@utils/logger';

import {post} from './api';

const logger = getLogger('alert-receipt');

/** Both IDs are UUIDs; anything else never reaches a URL. */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What POST /alerts/{alert_id}/received answers; `recorded` is false on a repeat. */
export interface AlertReceipt {
  alert_id: string;
  device_id: string;
  recorded: boolean;
}

interface ReceiptTarget {
  alertId: string;
  deviceId: string;
}

/** The alert and device an alert push names, or null when it names none. */
export function receiptTargetOf(
  data: RemoteMessage['data'],
): ReceiptTarget | null {
  if (data?.type !== ALERT_MESSAGE_TYPE) {
    return null;
  }
  const alertId = data[ALERT_DATA_ALERT_ID];
  const deviceId = data[ALERT_DATA_DEVICE_ID];
  if (
    typeof alertId !== 'string' ||
    typeof deviceId !== 'string' ||
    !UUID_PATTERN.test(alertId) ||
    !UUID_PATTERN.test(deviceId)
  ) {
    return null;
  }
  return {alertId, deviceId};
}

/**
 * Tells the API this phone received the alert. Never throws: a receipt that
 * cannot be sent (offline, an older API) must not disturb the ringing.
 *
 * @returns Whether the API accepted the receipt.
 */
export async function acknowledgeAlert(
  message: RemoteMessage,
): Promise<boolean> {
  const target = receiptTargetOf(message.data);
  if (target === null) {
    return false;
  }
  try {
    await post<{device_id: string}, AlertReceipt>(
      API_ROUTES.ALERT_RECEIVED(target.alertId),
      {device_id: target.deviceId},
    );
    return true;
  } catch (error) {
    logger.warn('Could not acknowledge the alert', {error});
    return false;
  }
}

/** Rings first, then acknowledges; the receipt never delays the ring. */
export async function handleAlertPush(message: RemoteMessage): Promise<void> {
  await presentAlert(message);
  await acknowledgeAlert(message);
}
