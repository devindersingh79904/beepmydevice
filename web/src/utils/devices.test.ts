/** Pure device selectors (`utils/devices.ts`). */

import {describe, expect, it} from 'vitest';

import {makeDevice} from '@/test/fixtures';
import type {DeviceStatusFrame} from '@/types/models';
import {WS_EVENTS} from '@/utils/constants';
import {filterDevices, withoutRemoved} from '@/utils/devices';

function frame(overrides: Partial<DeviceStatusFrame>): DeviceStatusFrame {
  return {
    type: WS_EVENTS.DEVICE_REMOVED,
    device_id: null,
    status: null,
    battery: null,
    timestamp: '2026-12-05T12:00:00Z',
    ...overrides,
  };
}

const A = makeDevice({device_id: 'a', device_name: 'Alpha', status: 'ONLINE', battery_level: 10});
const B = makeDevice({device_id: 'b', device_name: 'bravo', status: 'OFFLINE', battery_level: null});
const C = makeDevice({device_id: 'c', device_name: 'Charlie', status: 'UNKNOWN', battery_level: 90});

describe('withoutRemoved (BE-027)', () => {
  it('drops the device a device_removed frame names', () => {
    expect(withoutRemoved([A, B], frame({device_id: 'a'}))).toEqual([B]);
  });

  it('returns the same list for a frame naming no device, or another type', () => {
    const list = [A, B];
    expect(withoutRemoved(list, frame({}))).toBe(list);
    expect(withoutRemoved(list, frame({type: WS_EVENTS.DEVICE_ADDED, device_id: 'a'}))).toBe(list);
    expect(withoutRemoved(list, frame({device_id: 'z'}))).toBe(list);
  });
});

describe('filterDevices', () => {
  it('treats "offline" as "not online", so it includes a device on another network', () => {
    expect(filterDevices([A, B, C], 'offline', '', 'name').map(d => d.device_id)).toEqual(['b', 'c']);
    expect(filterDevices([A, B, C], 'online', '', 'name').map(d => d.device_id)).toEqual(['a']);
  });

  it('searches names case-insensitively, ignoring surrounding space', () => {
    expect(filterDevices([A, B, C], 'all', '  BRA ', 'name').map(d => d.device_id)).toEqual(['b']);
  });

  it('sorts by status online, off-network, offline, and by battery with unknown last', () => {
    expect(filterDevices([B, C, A], 'all', '', 'status').map(d => d.device_id)).toEqual(['a', 'c', 'b']);
    expect(filterDevices([B, A, C], 'all', '', 'battery').map(d => d.device_id)).toEqual(['c', 'a', 'b']);
  });

  it('does not reorder the list it was given', () => {
    const list = [C, B, A];
    filterDevices(list, 'all', '', 'name');
    expect(list.map(d => d.device_id)).toEqual(['c', 'b', 'a']);
  });
});
