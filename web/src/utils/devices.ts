/**
 * Pure device selectors: no I/O, so pages and hooks can derive from the list
 * without going through a service (QUAL-018).
 */

import type {Device, DeviceStatus, DeviceStatusFrame} from '@/types/models';
import {WS_EVENTS} from '@/utils/constants';
import {deviceLabel} from '@/utils/format';

/**
 * Presentation only; the server runs the real check. Only UNKNOWN blocks an
 * alert — OFFLINE phones still receive a push. About the target only: any
 * member of the network may send (D12), whoever owns the device. Mirrors
 * `is_alertable` in the backend and `frontend/src/utils/helpers.ts`; change
 * all three together.
 */
export function isAlertable(device: Device): boolean {
  return device.status !== 'UNKNOWN';
}

/** Each device once, in first-seen order, holding its latest data (FE-003). */
export function uniqueDevices(devices: Device[]): Device[] {
  const byId = new Map<string, Device>();
  devices.forEach(device => byId.set(device.device_id, device));
  return [...byId.values()];
}

/**
 * A status frame applied to the list in place, or null when only a refetch can
 * tell what changed: a registration, a removal, a move, a device the list does
 * not hold yet, or one that left the network (UNKNOWN is never listed).
 * Mirrors `applyStatusUpdate` in `frontend/src/utils/helpers.ts`.
 */
export function applyStatusFrame(devices: Device[], frame: DeviceStatusFrame): Device[] | null {
  const isListed = devices.some(device => device.device_id === frame.device_id);
  if (frame.type !== WS_EVENTS.DEVICE_STATUS || frame.status === 'UNKNOWN' || !isListed) {
    return null;
  }
  return devices.map(device =>
    device.device_id === frame.device_id
      ? {
          ...device,
          // A null field on the frame means "unchanged".
          status: frame.status ?? device.status,
          battery_level: frame.battery ?? device.battery_level,
          // ONLINE comes from a heartbeat; OFFLINE from the server noticing silence.
          last_heartbeat: frame.status === 'ONLINE' ? frame.timestamp : device.last_heartbeat,
        }
      : device,
  );
}

/**
 * The list without the device a `device_removed` frame names, so it leaves the
 * screen before the refetch that follows every structural frame answers
 * (BE-027). Any other frame, or one naming no listed device, returns `devices`.
 */
export function withoutRemoved(devices: Device[], frame: DeviceStatusFrame): Device[] {
  if (frame.type !== WS_EVENTS.DEVICE_REMOVED || frame.device_id === null) {
    return devices;
  }
  const kept = devices.filter(device => device.device_id !== frame.device_id);
  return kept.length === devices.length ? devices : kept;
}

/** The Devices filter: "offline" means "not online", so it includes UNKNOWN. */
export type StatusFilter = 'all' | 'online' | 'offline';
export type DeviceSortKey = 'name' | 'status' | 'battery';

/** Online first, then off-network, then asleep. */
const STATUS_RANK: Record<DeviceStatus, number> = {ONLINE: 0, UNKNOWN: 1, OFFLINE: 2};

function matchesStatus(device: Device, status: StatusFilter): boolean {
  if (status === 'online') {
    return device.status === 'ONLINE';
  }
  if (status === 'offline') {
    return device.status !== 'ONLINE';
  }
  return true;
}

function compareDevices(a: Device, b: Device, sort: DeviceSortKey): number {
  if (sort === 'status') {
    return STATUS_RANK[a.status] - STATUS_RANK[b.status];
  }
  if (sort === 'battery') {
    // Unknown battery sorts last, not as 0%.
    return (b.battery_level ?? -1) - (a.battery_level ?? -1);
  }
  return deviceLabel(a).localeCompare(deviceLabel(b));
}

/** The devices matching `status` and the name `query`, sorted by `sort`. */
export function filterDevices(
  devices: Device[],
  status: StatusFilter,
  query: string,
  sort: DeviceSortKey,
): Device[] {
  const needle = query.trim().toLowerCase();
  return devices
    .filter(device => matchesStatus(device, status))
    .filter(device => needle === '' || deviceLabel(device).toLowerCase().includes(needle))
    .sort((a, b) => compareDevices(a, b, sort));
}
