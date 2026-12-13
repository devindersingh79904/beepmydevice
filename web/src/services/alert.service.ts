/**
 * Alerts: the requests only. Deriving from the history is `utils/alerts.ts`.
 * A browser can send because the server authorizes on the sender belonging to
 * the network (D12).
 */

import {ALERT_STRINGS} from '@/constants/strings';
import type {AlertLog, SendAlertResult} from '@/types/models';
import type {Paged} from '@/types/api';
import {API_ROUTES, DEFAULT_PAGE_SIZE, FIRST_PAGE, MAX_ALERT_TARGETS} from '@/utils/constants';
import {getPaged, post} from '@/utils/api-client';
import {exceedsTargetLimit} from '@/utils/alerts';

/**
 * Send an alert. An empty `deviceIds` targets every device on the network.
 * Nothing but the targets rides with it: each recipient's own preferences
 * apply, and a recipient with notifications off comes back SUPPRESSED.
 *
 * @throws RangeError, before any request, when `deviceIds` names more than
 *   `MAX_ALERT_TARGETS` devices: the server would refuse it with a 422.
 */
export async function sendAlert(deviceIds: string[] = []): Promise<SendAlertResult> {
  if (exceedsTargetLimit(deviceIds)) {
    throw new RangeError(ALERT_STRINGS.tooManyTargets(MAX_ALERT_TARGETS));
  }
  return post<SendAlertResult>(API_ROUTES.ALERT_SEND, {device_ids: deviceIds});
}

/** The caller's alert history, newest first. */
export async function listAlerts(
  page: number = FIRST_PAGE,
  limit: number = DEFAULT_PAGE_SIZE,
): Promise<Paged<AlertLog>> {
  return getPaged<AlertLog>(API_ROUTES.ALERT_LOGS, {page, limit});
}

/** The alerts that targeted one device, newest first. */
export async function listAlertsForDevice(
  deviceId: string,
  page: number = FIRST_PAGE,
  limit: number = DEFAULT_PAGE_SIZE,
): Promise<Paged<AlertLog>> {
  return getPaged<AlertLog>(API_ROUTES.ALERT_LOGS_FOR_DEVICE(deviceId), {page, limit});
}
