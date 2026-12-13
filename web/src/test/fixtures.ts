/** Shared test data: one well-formed record of each API shape, overridable per test. */

import type {AlertLog, Device, NetworkRecord} from '@/types/models';

export function makeDevice(overrides: Partial<Device> = {}): Device {
  return {
    device_id: 'device-1',
    device_name: 'Pixel 8',
    device_type: 'android',
    device_os_version: '14',
    battery_level: 80,
    status: 'ONLINE',
    last_heartbeat: '2026-12-05T12:00:00Z',
    created_at: '2026-12-05T12:00:00Z',
    is_guest: false,
    ...overrides,
  };
}

export function makeNetwork(overrides: Partial<NetworkRecord> = {}): NetworkRecord {
  return {
    wifi_id: 'wifi-1',
    name: 'Home',
    ssid: 'Home-WiFi',
    bssids: ['10:20:30:40:50:60'],
    is_admin: true,
    member_count: 2,
    created_at: '2026-12-01T12:00:00Z',
    ...overrides,
  };
}

export function makeAlert(overrides: Partial<AlertLog> = {}): AlertLog {
  return {
    alert_id: 'alert-1',
    target_devices: ['device-1'],
    status: 'SENT',
    created_at: '2026-12-05T12:00:00Z',
    deliveries: [],
    ...overrides,
  };
}
