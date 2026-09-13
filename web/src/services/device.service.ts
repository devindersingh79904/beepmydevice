/** Devices. The dashboard reads and removes them; only the mobile app can register one. */

import type {Device, DiscoveredDevice} from '@/types/models';
import type {Paged} from '@/types/api';
import {API_ROUTES, DEFAULT_PAGE_SIZE, FIRST_PAGE} from '@/utils/constants';
import {del, get, getPaged} from '@/utils/api-client';

/** Every device on the caller's network, guests included. */
export async function listDevices(
  page: number = FIRST_PAGE,
  limit: number = DEFAULT_PAGE_SIZE,
): Promise<Paged<Device>> {
  return getPaged<Device>(API_ROUTES.DEVICE_LIST, {page, limit});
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
 * alert — OFFLINE phones still receive a push. Mirrors `is_alertable` in
 * the backend and `frontend/src/utils/helpers.ts`; change all three together.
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
