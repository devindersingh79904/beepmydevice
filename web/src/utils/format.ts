/** Presentation helpers. Formatting only; no decisions about reachability. */

import {BATTERY_LOW_THRESHOLD, DAY_MS, DEVICE_TYPE_LABEL, HOUR_MS, MINUTE_MS} from './constants';
import type {Device, DeviceType} from '@/types/models';

/** "2 min ago"; "Never" for a device that has not yet reported. */
export function relativeTime(iso: string | null, now: number = Date.now()): string {
  if (iso === null) {
    return 'Never';
  }

  const then = Date.parse(iso);
  if (Number.isNaN(then)) {
    return 'Unknown';
  }

  const elapsed = now - then;

  // Also covers clock skew putting a timestamp slightly in the future.
  if (elapsed < MINUTE_MS) {
    return 'Just now';
  }
  if (elapsed < HOUR_MS) {
    const minutes = Math.floor(elapsed / MINUTE_MS);
    return `${minutes} min ago`;
  }
  if (elapsed < DAY_MS) {
    const hours = Math.floor(elapsed / HOUR_MS);
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }

  const days = Math.floor(elapsed / DAY_MS);
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}

/** "Today 2:45 PM" / "Yesterday 9:15 AM" / "31 Aug 2026, 9:15 AM". */
export function timestamp(iso: string, now: number = Date.now()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) {
    return 'Unknown';
  }

  const time = then.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
  const today = new Date(now);

  if (isSameDay(then, today)) {
    return `Today ${time}`;
  }

  const yesterday = new Date(now - DAY_MS);
  if (isSameDay(then, yesterday)) {
    return `Yesterday ${time}`;
  }

  const date = then.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${date}, ${time}`;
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
    return 'Unknown';
  }
  return date.toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'});
}

/** "31 August 2026". Locale pinned so a legal date cannot be misread. */
export function longDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Unknown';
  }
  return date.toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'});
}

export function deviceTypeLabel(type: DeviceType): string {
  return DEVICE_TYPE_LABEL[type] ?? type;
}

export function deviceLabel(device: Device): string {
  const name = device.device_name?.trim();
  return name !== undefined && name !== '' ? name : 'Unnamed device';
}

export function isBatteryLow(level: number | null): boolean {
  return level !== null && level <= BATTERY_LOW_THRESHOLD;
}

/** "85%", or an em dash for a device that has never reported one. */
export function batteryLabel(level: number | null): string {
  return level === null ? '—' : `${level}%`;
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

/** Pluralise a countable noun: `count(1, 'device')` is "1 device". */
export function count(n: number, noun: string, plural?: string): string {
  return n === 1 ? `1 ${noun}` : `${n} ${plural ?? `${noun}s`}`;
}

/** "14:05", local; when an invite expires. */
export function clockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Unknown';
  }
  return date.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
}
