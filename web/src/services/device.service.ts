/** Devices. The dashboard reads and removes them; only the mobile app can register one. */

import type {Device, DeviceStatusFrame, DiscoveredDevice} from '@/types/models';
import type {Paged} from '@/types/api';
import {
  API_ROUTES,
  DEFAULT_PAGE_SIZE,
  FIRST_PAGE,
  MAX_PAGE_SIZE,
  WS_EVENTS,
} from '@/utils/constants';
import {del, get, getPaged} from '@/utils/api-client';

/**
 * The devices that belong to the caller's network now, guests included: the
 * network they administer, else the one they joined (D12). Devices that left
 * (UNKNOWN) are not returned (D2).
 */
export async function listDevices(
  page: number = FIRST_PAGE,
  limit: number = DEFAULT_PAGE_SIZE,
): Promise<Paged<Device>> {
  return getPaged<Device>(API_ROUTES.DEVICE_LIST, {page, limit});
}

/** Each device once, in first-seen order, holding its latest data (FE-003). */
export function uniqueDevices(devices: Device[]): Device[] {
  const byId = new Map<string, Device>();
  devices.forEach(device => byId.set(device.device_id, device));
  return [...byId.values()];
}

/**
 * Every device of the network: every page, in the API's largest page size,
 * each device once (FE-004). Pages are cut by a stable key server-side, but a
 * registration between two requests can still shift a row across the boundary.
 */
export async function listAllDevices(): Promise<Device[]> {
  const items: Device[] = [];
  let page = FIRST_PAGE;
  let hasNext = true;
  while (hasNext) {
    const result = await listDevices(page, MAX_PAGE_SIZE);
    items.push(...result.items);
    hasNext =
      result.pagination !== null &&
      result.pagination.has_next &&
      page < result.pagination.total_pages;
    page += 1;
  }
  return uniqueDevices(items);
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

export async function getDevice(deviceId: string): Promise<Device> {
  return get<Device>(API_ROUTES.DEVICE_DETAIL(deviceId));
}

/** The network admin may remove any device on their network, guests included. */
export async function removeDevice(deviceId: string): Promise<void> {
  await del(API_ROUTES.DEVICE_DETAIL(deviceId));
}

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

/** What the mobile app discovered on this network. A browser cannot scan, so read-only. */
export async function listDiscovered(): Promise<DiscoveredDevice[]> {
  return get<DiscoveredDevice[]>(API_ROUTES.DEVICE_DISCOVERED);
}

/** Drop one observation; a later scan may bring it back. */
export async function ignoreDiscovered(discoveredId: string): Promise<void> {
  await del(API_ROUTES.DEVICE_DISCOVERED_DETAIL(discoveredId));
}
