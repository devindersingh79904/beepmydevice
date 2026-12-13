/**
 * Devices: the requests only. The dashboard reads and removes them; only the
 * mobile app can register one. Deriving from the list is `utils/devices.ts`.
 */

import type {Device, DiscoveredDevice} from '@/types/models';
import type {Paged} from '@/types/api';
import {API_ROUTES, DEFAULT_PAGE_SIZE, FIRST_PAGE, MAX_PAGE_SIZE} from '@/utils/constants';
import {del, get, getPaged} from '@/utils/api-client';
import {uniqueDevices} from '@/utils/devices';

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

/** One device of the caller's network, even an UNKNOWN one (FEAT-013). */
export async function getDevice(deviceId: string): Promise<Device> {
  return get<Device>(API_ROUTES.DEVICE_DETAIL(deviceId));
}

/** The network admin may remove any device on their network, guests included. */
export async function removeDevice(deviceId: string): Promise<void> {
  await del(API_ROUTES.DEVICE_DETAIL(deviceId));
}

/** What the mobile app discovered on this network. A browser cannot scan, so read-only. */
export async function listDiscovered(): Promise<DiscoveredDevice[]> {
  return get<DiscoveredDevice[]>(API_ROUTES.DEVICE_DISCOVERED);
}

/** Drop one observation; a later scan may bring it back. */
export async function ignoreDiscovered(discoveredId: string): Promise<void> {
  await del(API_ROUTES.DEVICE_DISCOVERED_DETAIL(discoveredId));
}
