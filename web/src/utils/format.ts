/** Presentation helpers. Formatting only; no decisions about reachability. */

import {COMMON_STRINGS, DEVICE_TYPE_LABEL, TIME_STRINGS} from '@/constants/strings';
import type {Device, DeviceType} from '@/types/models';

import {BATTERY_LOW_THRESHOLD, DAY_MS, HOUR_MS, MINUTE_MS} from './constants';

/**
 * "2 min ago"; "Never" for a device that has not yet reported. Mirrors
 * `formatRelativeTime` in `frontend/src/utils/helpers.ts`: same thresholds,
 * same words (QUAL-029, guarded by `utils/mirrors.test.ts`).
 */
export function relativeTime(iso: string | null, now: number = Date.now()): string {
  if (iso === null) {
    return TIME_STRINGS.NEVER;
  }

  const then = Date.parse(iso);
  if (Number.isNaN(then)) {
    return TIME_STRINGS.UNKNOWN;
  }

  const elapsed = now - then;

  // Also covers clock skew putting a timestamp slightly in the future.
  if (elapsed < MINUTE_MS) {
    return TIME_STRINGS.JUST_NOW;
  }
  if (elapsed < HOUR_MS) {
    return TIME_STRINGS.minutesAgo(Math.floor(elapsed / MINUTE_MS));
  }
  if (elapsed < DAY_MS) {
    return TIME_STRINGS.hoursAgo(Math.floor(elapsed / HOUR_MS));
  }
  return TIME_STRINGS.daysAgo(Math.floor(elapsed / DAY_MS));
}

/** "Today 2:45 PM" / "Yesterday 9:15 AM" / "31 Aug 2026, 9:15 AM". */
export function timestamp(iso: string, now: number = Date.now()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) {
    return TIME_STRINGS.UNKNOWN;
  }

  const time = then.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
  const today = new Date(now);

  if (isSameDay(then, today)) {
    return TIME_STRINGS.today(time);
  }

  const yesterday = new Date(now - DAY_MS);
  if (isSameDay(then, yesterday)) {
    return TIME_STRINGS.yesterday(time);
  }

  const date = then.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return TIME_STRINGS.dateTime(date, time);
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** "31 Aug 2026". */
export function shortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return TIME_STRINGS.UNKNOWN;
  }
  return date.toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'});
}

export function deviceTypeLabel(type: DeviceType): string {
  return DEVICE_TYPE_LABEL[type] ?? type;
}

export function deviceLabel(device: Device): string {
  const name = device.device_name?.trim();
  return name !== undefined && name !== '' ? name : COMMON_STRINGS.UNNAMED_DEVICE;
}

export function isBatteryLow(level: number | null): boolean {
  return level !== null && level <= BATTERY_LOW_THRESHOLD;
}

/** "85%", or an em dash for a device that has never reported one. */
export function batteryLabel(level: number | null): string {
  return level === null ? COMMON_STRINGS.NO_VALUE : `${level}%`;
}

/** Initials for the sidebar avatar. */
export function initials(email: string): string {
  const local = email.split('@')[0] ?? '';
  const parts = local.split(/[._-]+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase() || '?';
}

/** Pluralise a countable noun from `NOUNS`: `count(1, NOUNS.DEVICE)` is "1 device". */
export function count(n: number, [singular, plural]: readonly [string, string]): string {
  return n === 1 ? `1 ${singular}` : `${n} ${plural}`;
}

/** "14:05", local; when an invite expires. */
export function clockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return TIME_STRINGS.UNKNOWN;
  }
  return date.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
}
