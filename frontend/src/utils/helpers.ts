/** Small pure helpers shared across screens and components. */

import {colors} from '@styles/theme';
import type {
  Device,
  DeviceStatus,
  DeviceStatusUpdate,
  DeviceType,
} from '@/types/device';

import {
  BATTERY_LOW_THRESHOLD,
  HOURS_PER_DAY,
  MINUTES_PER_HOUR,
  MS_PER_SECOND,
  SECONDS_PER_MINUTE,
  WS_EVENTS,
} from './constants';

export interface StatusPalette {
  text: string;
  background: string;
  border: string;
}

const MAC_GROUP_SIZE = 2;
const MAC_LENGTH = 12;

/** E.g. "2 min ago". */
export function formatRelativeTime(isoTimestamp: string | null): string {
  if (isoTimestamp === null) {
    return 'Never';
  }

  const then = Date.parse(isoTimestamp);
  if (Number.isNaN(then)) {
    return 'Unknown';
  }

  const seconds = Math.floor((Date.now() - then) / MS_PER_SECOND);
  if (seconds < SECONDS_PER_MINUTE) {
    return 'Just now';
  }

  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes} min ago`;
  }

  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) {
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }

  const days = Math.floor(hours / HOURS_PER_DAY);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

/** E.g. "Aug 30, 2026", in the device's locale. */
export function formatDate(isoTimestamp: string | null): string {
  if (isoTimestamp === null) {
    return 'Unknown';
  }
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return 'Unknown';
  }
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/** E.g. "4 September 2026"; locale pinned so a legal date cannot be misread. */
export function formatLongDate(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return 'Unknown';
  }
  return parsed.toLocaleDateString('en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/** Feather icon name. */
export function getDeviceIcon(deviceType: DeviceType): string {
  switch (deviceType) {
    case 'ios':
    case 'android':
      return 'smartphone';
    case 'macos':
    case 'windows':
      return 'monitor';
  }
}

export function getDeviceTypeLabel(deviceType: DeviceType): string {
  switch (deviceType) {
    case 'ios':
      return 'iOS Phone';
    case 'android':
      return 'Android Phone';
    case 'macos':
      return 'Mac Computer';
    case 'windows':
      return 'Windows PC';
  }
}

export function getStatusColor(status: DeviceStatus): string {
  return getStatusPalette(status).text;
}

export function getStatusPalette(status: DeviceStatus): StatusPalette {
  switch (status) {
    case 'ONLINE':
      return {
        text: colors.statusOnlineText,
        background: colors.statusOnlineBackground,
        border: colors.statusOnlineBorder,
      };
    case 'OFFLINE':
      return {
        text: colors.statusOfflineText,
        background: colors.statusOfflineBackground,
        border: colors.statusOfflineBorder,
      };
    case 'UNKNOWN':
      return {
        text: colors.statusUnknownText,
        background: colors.statusUnknownBackground,
        border: colors.statusUnknownBorder,
      };
  }
}

export function getBatteryColor(batteryLevel: number | null): string {
  if (batteryLevel === null) {
    return colors.textSecondary;
  }
  return batteryLevel <= BATTERY_LOW_THRESHOLD
    ? colors.batteryLow
    : colors.batteryNormal;
}

/**
 * Only UNKNOWN (left this WiFi) blocks an alert; push still reaches an OFFLINE
 * phone. About the target only: anyone in the network may send (D12), and
 * whose device it is never matters. Must match is_alertable on the server and
 * in web/.
 */
export function canReceiveAlert(status: DeviceStatus): boolean {
  return status !== 'UNKNOWN';
}

/**
 * Guests and other members' phones are valid targets; sending needs only a
 * user token of someone in the network, which the server checks (D12).
 */
export function canSendAlertTo(device: Device): boolean {
  return canReceiveAlert(device.status);
}

/** Uppercase, colon-separated; matches the backend. */
export function normalizeMacAddress(macAddress: string): string {
  const hex = macAddress.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length !== MAC_LENGTH) {
    return macAddress.trim().toUpperCase();
  }
  return (hex.match(new RegExp(`.{${MAC_GROUP_SIZE}}`, 'g')) ?? []).join(':');
}

/** "14:05"-style local time, e.g. when an invite expires. */
export function formatClockTime(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return '';
  }
  return parsed.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Each device once, in first-seen order, holding its latest data (FE-003). */
export function uniqueDevices(devices: Device[]): Device[] {
  const byId = new Map<string, Device>();
  devices.forEach(device => byId.set(device.device_id, device));
  return [...byId.values()];
}

/**
 * A status frame applied to the list in place, or null when only a refetch
 * can tell what changed: a registration, a removal, a move, a device the list
 * does not hold yet, or one that left the network (UNKNOWN is never listed).
 * Mirrored in web/src/services/device.service.ts.
 */
export function applyStatusUpdate(
  devices: Device[],
  update: DeviceStatusUpdate,
): Device[] | null {
  const isListed = devices.some(
    device => device.device_id === update.device_id,
  );
  if (
    update.type !== WS_EVENTS.DEVICE_STATUS ||
    update.status === 'UNKNOWN' ||
    !isListed
  ) {
    return null;
  }
  return devices.map(device =>
    device.device_id === update.device_id
      ? {
          ...device,
          // Null means "unchanged", not "cleared".
          status: update.status ?? device.status,
          battery_level: update.battery ?? device.battery_level,
          // ONLINE comes from a heartbeat; OFFLINE from the server noticing silence.
          last_heartbeat:
            update.status === 'ONLINE'
              ? update.timestamp
              : device.last_heartbeat,
        }
      : device,
  );
}
