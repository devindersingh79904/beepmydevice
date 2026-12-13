/** Small pure helpers shared across screens and components. */

import {DEVICE_STRINGS, TIME_STRINGS} from '@/constants/strings';
import {colors} from '@styles/theme';
import type {
  AlertDeliveryStatus,
  AlertLog,
  AlertOutcome,
  DeliveryStatus,
  Device,
  DeviceStatus,
  DeviceStatusUpdate,
  DeviceType,
  WsEventType,
} from '@/types/device';

import {
  BATTERY_LOW_THRESHOLD,
  DEVICE_NAME_MAX_LENGTH,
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

/**
 * E.g. "2 min ago". Mirrored in web/src/utils/format.ts (`relativeTime`):
 * same thresholds, same words (QUAL-029; guarded by utils.test.ts).
 */
export function formatRelativeTime(isoTimestamp: string | null): string {
  if (isoTimestamp === null) {
    return TIME_STRINGS.NEVER;
  }

  const then = Date.parse(isoTimestamp);
  if (Number.isNaN(then)) {
    return TIME_STRINGS.UNKNOWN;
  }

  // Also covers clock skew putting a timestamp slightly in the future.
  const seconds = Math.floor((Date.now() - then) / MS_PER_SECOND);
  if (seconds < SECONDS_PER_MINUTE) {
    return TIME_STRINGS.JUST_NOW;
  }

  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  if (minutes < MINUTES_PER_HOUR) {
    return TIME_STRINGS.minutesAgo(minutes);
  }

  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) {
    return TIME_STRINGS.hoursAgo(hours);
  }

  return TIME_STRINGS.daysAgo(Math.floor(hours / HOURS_PER_DAY));
}

/** E.g. "Aug 30, 2026", in the device's locale. */
export function formatDate(isoTimestamp: string | null): string {
  if (isoTimestamp === null) {
    return TIME_STRINGS.UNKNOWN;
  }
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return TIME_STRINGS.UNKNOWN;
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
    return TIME_STRINGS.UNKNOWN;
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
  return DEVICE_STRINGS.TYPE_LABEL[deviceType];
}

/** "Online", "Offline", "Off network": the web dashboard's words (QUAL-004). */
export function getStatusLabel(status: DeviceStatus): string {
  return DEVICE_STRINGS.STATUS_LABEL[status];
}

/** A device's display name: its own, else what kind of device it is. */
export function getDeviceName(device: Device): string {
  return device.device_name ?? getDeviceTypeLabel(device.device_type);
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
 * whose device it is never matters -- guests and other members' phones are
 * valid targets. Must match is_alertable on the server and `isAlertable` in
 * web/src/utils/devices.ts (QUAL-023).
 */
export function isAlertable(device: Pick<Device, 'status'>): boolean {
  return device.status !== 'UNKNOWN';
}

/** The alert button's label: says why when the device cannot be beeped (QUAL-022). */
export function alertButtonLabel(device: Pick<Device, 'status'>): string {
  return isAlertable(device)
    ? DEVICE_STRINGS.SEND_ALERT
    : DEVICE_STRINGS.ON_ANOTHER_NETWORK;
}

/**
 * A device name for the register request (DB-014): never empty, at most
 * DEVICE_NAME_MAX_LENGTH code points. A blank name from the OS falls back to the model,
 * then to the kind of device.
 */
export function toRegisteredName(
  reported: string,
  model: string,
  deviceType: DeviceType,
): string {
  const name =
    reported.trim() || model.trim() || getDeviceTypeLabel(deviceType);
  // By code point, as the API (Python len) counts: slice() splits surrogate pairs.
  return Array.from(name).slice(0, DEVICE_NAME_MAX_LENGTH).join('');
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

const WS_EVENT_TYPES: readonly string[] = Object.values(WS_EVENTS);
const DEVICE_STATUSES: readonly string[] = ['ONLINE', 'OFFLINE', 'UNKNOWN'];

function isWsEventType(value: string): value is WsEventType {
  return WS_EVENT_TYPES.includes(value);
}

function isDeviceStatus(value: unknown): value is DeviceStatus {
  return typeof value === 'string' && DEVICE_STATUSES.includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * A parsed /ws/status frame checked field by field, or null when it is not one
 * (PLAY-027). An unknown `type`, or a `device_status` frame without a string
 * `device_id`, is dropped; a field of the wrong type reads as "unchanged",
 * which is what null means in a frame, so a bad `timestamp` keeps the last
 * heartbeat instead of blanking it.
 */
export function parseStatusFrame(raw: unknown): DeviceStatusUpdate | null {
  if (
    !isRecord(raw) ||
    typeof raw.type !== 'string' ||
    !isWsEventType(raw.type)
  ) {
    return null;
  }
  const deviceId = stringOrNull(raw.device_id);
  if (raw.type === WS_EVENTS.DEVICE_STATUS && deviceId === null) {
    return null;
  }
  return {
    type: raw.type,
    device_id: deviceId,
    status: isDeviceStatus(raw.status) ? raw.status : null,
    battery:
      typeof raw.battery === 'number' && Number.isFinite(raw.battery)
        ? raw.battery
        : null,
    timestamp: stringOrNull(raw.timestamp),
  };
}

/**
 * A status frame applied to the list in place, or null when only a refetch
 * can tell what changed: a registration, a removal, a move, a device the list
 * does not hold yet, or one that left the network (UNKNOWN is never listed).
 * Mirrored in web/src/utils/devices.ts (`applyStatusFrame`).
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
            update.status === 'ONLINE' && update.timestamp !== null
              ? update.timestamp
              : device.last_heartbeat,
        }
      : device,
  );
}

const SEMVER_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

/** [major, minor, patch], or null for anything that is not x.y.z. */
function parseVersion(version: string): [number, number, number] | null {
  const match = SEMVER_PATTERN.exec(version.trim());
  if (match === null) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Whether `current` is older than `minimum` (PLAY-045). Pre-release and build
 * suffixes are ignored. Either version unreadable means "not older": a
 * malformed value from the server must never lock anybody out.
 */
export function isVersionBelow(current: string, minimum: string): boolean {
  const have = parseVersion(current);
  const need = parseVersion(minimum);
  if (have === null || need === null) {
    return false;
  }
  for (let index = 0; index < have.length; index += 1) {
    if (have[index] !== need[index]) {
      return have[index] < need[index];
    }
  }
  return false;
}

/** Statuses that mean the push went out (or was acknowledged). */
const REACHED: readonly DeliveryStatus[] = ['PENDING', 'SENT', 'RECEIVED'];

/**
 * What a send came to: any push out is `sent`; otherwise, if notifications
 * were off on a target (ALERT_006), `suppressed` -- not a failure, and the
 * toast says why; anything else is `failed`. A 200 can carry all three.
 */
export function alertOutcome(deliveries: AlertDeliveryStatus[]): AlertOutcome {
  if (deliveries.some(item => REACHED.includes(item.status))) {
    return 'sent';
  }
  return deliveries.some(item => item.status === 'SUPPRESSED')
    ? 'suppressed'
    : 'failed';
}

/**
 * One device's outcome for an alert in its history: its own delivery when
 * the API recorded one, else the alert's overall status (older alerts).
 */
export function deliveryFor(alert: AlertLog, deviceId: string): DeliveryStatus {
  const own = alert.deliveries?.find(item => item.device_id === deviceId);
  return own?.status ?? alert.status;
}
