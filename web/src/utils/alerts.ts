/**
 * Pure alert selectors: naming targets, per-device outcomes, the activity
 * figures and the Alerts filters. No I/O, so pages derive from fetched data
 * without going through a service (QUAL-018).
 */

import {ALERT_STRINGS} from '@/constants/strings';
import type {AlertDelivery, AlertLog, AlertStatus, DeliveryStatus, Device, SendAlertResult} from '@/types/models';
import {ACTIVITY_WINDOW_DAYS, DAY_MS, MAX_ALERT_TARGETS, SHORT_ID_LENGTH} from '@/utils/constants';

/** True when one alert would name more devices than the server accepts. */
export function exceedsTargetLimit(deviceIds: readonly string[]): boolean {
  return deviceIds.length > MAX_ALERT_TARGETS;
}

/** A target's name, or, for one no longer listed or unnamed, its short ID (QUAL-022). */
export function targetName(id: string, device: Device | undefined): string {
  const name = device?.device_name?.trim();
  return name !== undefined && name !== ''
    ? name
    : ALERT_STRINGS.removedDevice(id.slice(0, SHORT_ID_LENGTH));
}

/** Resolve an alert's target IDs to names; a removed target keeps its short ID. */
export function targetNames(alert: AlertLog, devices: Device[]): string[] {
  const byId = new Map(devices.map(device => [device.device_id, device]));
  return alert.target_devices.map(id => targetName(id, byId.get(id)));
}

/** One target of a logged alert, with its own outcome. */
export interface TargetDelivery {
  deviceId: string;
  name: string;
  /** Null for an alert logged before per-target records existed (FEAT-005). */
  status: DeliveryStatus | null;
  errorCode: string | null;
  receivedAt: string | null;
}

/** Every target of `alert`, in send order, joined with its delivery record if it has one. */
export function targetDeliveries(alert: AlertLog, devices: Device[]): TargetDelivery[] {
  const byId = new Map(devices.map(device => [device.device_id, device]));
  const deliveries = new Map((alert.deliveries ?? []).map(delivery => [delivery.device_id, delivery]));
  return alert.target_devices.map(id => {
    const delivery = deliveries.get(id);
    return {
      deviceId: id,
      name: targetName(id, byId.get(id)),
      status: delivery?.status ?? null,
      errorCode: delivery?.error_code ?? null,
      receivedAt: delivery?.received_at ?? null,
    };
  });
}

/** How one send went, per device: reached (SENT/RECEIVED), suppressed, failed. */
export interface SendSummary {
  total: number;
  reached: number;
  suppressed: number;
  failed: number;
}

export function summarizeSend(result: SendAlertResult): SendSummary {
  const tally = (match: (status: DeliveryStatus) => boolean): number =>
    result.delivery_status.filter(entry => match(entry.status)).length;
  return {
    total: result.delivery_status.length,
    reached: tally(status => status === 'SENT' || status === 'RECEIVED'),
    suppressed: tally(status => status === 'SUPPRESSED'),
    failed: tally(status => status === 'FAILED'),
  };
}

/** The log stores the resolved targets, so a whole-network alert reads as Multiple. */
export function targetKind(alert: AlertLog): 'Single' | 'Multiple' {
  return alert.target_devices.length === 1 ? 'Single' : 'Multiple';
}

/** One column of the activity chart. */
export interface ActivityDay {
  /** Midnight local time. */
  date: Date;
  /** Single-letter weekday. */
  label: string;
  count: number;
}

/** Bucket alerts into the last N days, oldest first, keeping empty days. */
export function bucketByDay(
  alerts: AlertLog[],
  days: number = ACTIVITY_WINDOW_DAYS,
  now: number = Date.now(),
): ActivityDay[] {
  const buckets: ActivityDay[] = [];
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(date.getDate() - offset);
    buckets.push({
      date,
      label: date.toLocaleDateString(undefined, {weekday: 'narrow'}),
      count: 0,
    });
  }

  const earliest = buckets[0]?.date.getTime() ?? now;

  for (const alert of alerts) {
    const at = Date.parse(alert.created_at);
    if (Number.isNaN(at) || at < earliest) {
      continue;
    }
    const day = new Date(at);
    day.setHours(0, 0, 0, 0);
    const index = buckets.findIndex(bucket => bucket.date.getTime() === day.getTime());
    if (index >= 0) {
      const bucket = buckets[index];
      if (bucket) {
        bucket.count += 1;
      }
    }
  }

  return buckets;
}

/** Alerts raised since local midnight. */
export function sentToday(alerts: AlertLog[], now: number = Date.now()): number {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return alerts.filter(alert => Date.parse(alert.created_at) >= midnight.getTime()).length;
}

/** The Activity screen's delivery figure over a sample of alerts. */
export interface DeliveryStats {
  /** Percent of measured pushes that reached the provider or the phone; null when none was measured. */
  rate: number | null;
  /** Pushes the rate is over. */
  measured: number;
  /** Targets skipped because their owner turned notifications off: not failures, so not measured. */
  suppressed: number;
}

/** Each outcome an alert contributes: its deliveries, or for an older alert its overall status. */
function outcomesOf(alert: AlertLog): DeliveryStatus[] {
  const deliveries = alert.deliveries ?? [];
  if (deliveries.length > 0) {
    return deliveries.map(delivery => delivery.status);
  }
  // Before per-target records, FAILED could not tell suppression from failure; it counts as one push.
  return [alert.status];
}

/**
 * Delivery over the sample, counted per target where deliveries exist. A
 * suppressed target is reported apart, since nothing was meant to reach it,
 * and a pending one is not counted yet.
 */
export function deliveryStats(alerts: AlertLog[]): DeliveryStats {
  const outcomes = alerts.flatMap(outcomesOf);
  const suppressed = outcomes.filter(status => status === 'SUPPRESSED').length;
  const measured = outcomes.filter(status => status !== 'SUPPRESSED' && status !== 'PENDING');
  const reached = measured.filter(status => status === 'SENT' || status === 'RECEIVED').length;
  return {
    rate: measured.length === 0 ? null : Math.round((reached / measured.length) * 100),
    measured: measured.length,
    suppressed,
  };
}

/** An outcome the Alerts filter can pick. */
export type OutcomeFilter = 'all' | 'SENT' | 'RECEIVED' | 'FAILED' | 'SUPPRESSED';

/**
 * True when any target of `alert` had `outcome`, read from its deliveries; an
 * older alert without them matches on its overall status, and never on
 * SUPPRESSED, which it could not record.
 */
export function matchesOutcome(alert: AlertLog, outcome: OutcomeFilter): boolean {
  if (outcome === 'all') {
    return true;
  }
  const deliveries = alert.deliveries ?? [];
  if (deliveries.length === 0) {
    return alert.status === outcome;
  }
  return deliveries.some(delivery => delivery.status === outcome);
}

/** The device targeted most often in this sample, with its count. */
export function mostAlerted(
  alerts: AlertLog[],
  devices: Device[],
): {name: string; count: number} | null {
  const tally = new Map<string, number>();
  for (const alert of alerts) {
    for (const id of alert.target_devices) {
      tally.set(id, (tally.get(id) ?? 0) + 1);
    }
  }

  let bestId: string | null = null;
  let bestCount = 0;
  for (const [id, n] of tally) {
    if (n > bestCount) {
      bestId = id;
      bestCount = n;
    }
  }

  if (bestId === null) {
    return null;
  }

  const device = devices.find(candidate => candidate.device_id === bestId);
  return {
    name: targetName(bestId, device),
    count: bestCount,
  };
}

/**
 * One device's own delivery within a logged alert, or null when the alert
 * predates per-target records (FEAT-005) or the device's record went with it.
 */
export function deliveryFor(alert: AlertLog, deviceId: string): AlertDelivery | null {
  return (alert.deliveries ?? []).find(delivery => delivery.device_id === deviceId) ?? null;
}

/**
 * The overall status of a send, or, from an API older than FEAT-005 that
 * omits it, the same rule worked out from the targets: failed when none was
 * reached.
 */
export function overallStatus(result: SendAlertResult, summary: SendSummary): AlertStatus {
  if (result.status !== undefined) {
    return result.status;
  }
  return summary.reached === 0 ? 'FAILED' : 'SENT';
}

/** The Alerts page's date filter: all time, or the last N days. */
export type RangeFilter = 'all' | '7' | '30';

export interface AlertFilters {
  status: OutcomeFilter;
  range: RangeFilter;
  /** A device ID, or 'all'. */
  deviceId: string;
}

export const NO_ALERT_FILTERS: AlertFilters = {status: 'all', range: 'all', deviceId: 'all'};

/** The alerts matching every filter. Client-side: the endpoint takes none. */
export function filterAlerts(
  alerts: AlertLog[],
  filters: AlertFilters,
  now: number = Date.now(),
): AlertLog[] {
  const earliest = filters.range === 'all' ? 0 : now - Number(filters.range) * DAY_MS;
  return alerts.filter(
    alert =>
      matchesOutcome(alert, filters.status) &&
      (filters.deviceId === 'all' || alert.target_devices.includes(filters.deviceId)) &&
      Date.parse(alert.created_at) >= earliest,
  );
}
