/** The client mirror of the backend's `is_alertable` (D12), paging and status frames. */

import {beforeEach, describe, expect, it, vi} from 'vitest';

import {listAllDevices} from '@/services/device.service';
import {applyStatusFrame, isAlertable} from '@/utils/devices';
import type {Device} from '@/types/models';
import {API_ROUTES, MAX_PAGE_SIZE, WS_EVENTS} from '@/utils/constants';

vi.mock('@/utils/api-client', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/utils/api-client');
  return {...actual, getPaged: vi.fn()};
});

const client = await import('@/utils/api-client');
const getPaged = vi.mocked(client.getPaged);

function page(items: Device[], current: number, totalPages: number): Awaited<ReturnType<typeof client.getPaged<Device>>> {
  return {
    items,
    pagination: {
      current_page: current,
      total_pages: totalPages,
      total_count: items.length,
      page_size: MAX_PAGE_SIZE,
      has_next: current < totalPages,
      has_prev: current > 1,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

function device(overrides: Partial<Device>): Device {
  return {
    device_id: 'device-1',
    device_name: 'Phone',
    device_type: 'android',
    device_os_version: '14',
    battery_level: null,
    status: 'ONLINE',
    last_heartbeat: null,
    created_at: '2026-12-05T12:00:00Z',
    is_guest: false,
    ...overrides,
  };
}

describe('isAlertable', () => {
  it.each([
    ['ONLINE', true],
    ['OFFLINE', true],
    ['UNKNOWN', false],
  ] as const)('decides a %s target by status alone, whoever owns it', (status, expected) => {
    expect(isAlertable(device({status}))).toBe(expected);
    expect(isAlertable(device({status, is_guest: true}))).toBe(expected);
  });
});

describe('listAllDevices', () => {
  it('reads every page at the largest size and lists each device once (FE-003, FE-004)', async () => {
    // A device that moved across the page boundary comes back on both pages.
    getPaged
      .mockResolvedValueOnce(page([device({device_id: 'a'}), device({device_id: 'b'})], 1, 2))
      .mockResolvedValueOnce(page([device({device_id: 'b'}), device({device_id: 'c'})], 2, 2));

    const listed = await listAllDevices();

    expect(listed.map(item => item.device_id)).toEqual(['a', 'b', 'c']);
    expect(getPaged).toHaveBeenCalledTimes(2);
    expect(getPaged).toHaveBeenNthCalledWith(1, API_ROUTES.DEVICE_LIST, {page: 1, limit: MAX_PAGE_SIZE});
    expect(getPaged).toHaveBeenNthCalledWith(2, API_ROUTES.DEVICE_LIST, {page: 2, limit: MAX_PAGE_SIZE});
  });
});

describe('applyStatusFrame', () => {
  const listed = [device({device_id: 'a', status: 'OFFLINE', battery_level: 40})];
  const at = '2026-12-05T13:00:00Z';

  it('patches a listed device, leaving null fields alone', () => {
    const patched = applyStatusFrame(listed, {
      type: WS_EVENTS.DEVICE_STATUS,
      device_id: 'a',
      status: 'ONLINE',
      battery: null,
      timestamp: at,
    });

    expect(patched).toEqual([{...listed[0], status: 'ONLINE', last_heartbeat: at}]);
  });

  it.each([
    ['a registration', {type: WS_EVENTS.DEVICE_ADDED, device_id: 'b', status: null}],
    ['a removal', {type: WS_EVENTS.DEVICE_REMOVED, device_id: 'a', status: null}],
    ['a device not listed yet', {type: WS_EVENTS.DEVICE_STATUS, device_id: 'b', status: 'ONLINE'}],
    ['a device that left', {type: WS_EVENTS.DEVICE_STATUS, device_id: 'a', status: 'UNKNOWN'}],
  ] as const)('asks for a refetch on %s', (_label, frame) => {
    expect(applyStatusFrame(listed, {...frame, battery: null, timestamp: at})).toBeNull();
  });
});
