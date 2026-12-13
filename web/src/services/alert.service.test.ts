/** The Activity screen's arithmetic (`utils/alerts.ts`) and the send request's target limit. */

import {describe, expect, it} from 'vitest';

import {sendAlert} from '@/services/alert.service';
import {
  bucketByDay,
  deliveryStats,
  exceedsTargetLimit,
  matchesOutcome,
  mostAlerted,
  summarizeSend,
  targetDeliveries,
  targetNames,
} from '@/utils/alerts';
import {serveApi} from '@/test/api';
import type {AlertDelivery, AlertLog, DeliveryStatus, Device} from '@/types/models';
import {API_ROUTES, MAX_ALERT_TARGETS} from '@/utils/constants';

/** `count` distinct device IDs. */
function ids(count: number): string[] {
  return Array.from({length: count}, (_unused, index) => `device-${index}`);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Fixed "now" so the day buckets do not shift with the wall clock. */
const NOW = new Date('2026-09-01T15:00:00Z').getTime();

function alert(overrides: Partial<AlertLog> = {}): AlertLog {
  return {
    alert_id: crypto.randomUUID(),
    target_devices: ['device-a'],
    status: 'SENT',
    created_at: new Date(NOW).toISOString(),
    ...overrides,
  };
}

function device(overrides: Partial<Device> = {}): Device {
  return {
    device_id: 'device-a',
    device_name: 'iPhone 15 Pro',
    device_type: 'ios',
    device_os_version: '17.2',
    battery_level: 85,
    status: 'ONLINE',
    last_heartbeat: new Date(NOW).toISOString(),
    created_at: new Date(NOW).toISOString(),
    is_guest: false,
    ...overrides,
  };
}

describe('bucketByDay', () => {
  it('keeps quiet days as zero columns', () => {
    const days = bucketByDay([alert()], 7, NOW);

    expect(days).toHaveLength(7);
    expect(days.filter(day => day.count === 0)).toHaveLength(6);
    expect(days[6]?.count).toBe(1);
  });

  it('drops alerts older than the window rather than piling them onto day one', () => {
    const old = alert({created_at: new Date(NOW - 30 * DAY_MS).toISOString()});
    const days = bucketByDay([old], 7, NOW);

    expect(days.reduce((total, day) => total + day.count, 0)).toBe(0);
  });

  it('runs oldest column first', () => {
    const days = bucketByDay([], 7, NOW);
    const times = days.map(day => day.date.getTime());

    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });
});

describe('deliveryStats', () => {
  it('has no rate for an empty sample, not zero', () => {
    expect(deliveryStats([])).toEqual({rate: null, measured: 0, suppressed: 0});
  });

  it('counts an older alert without deliveries by its overall status', () => {
    const alerts = [
      alert({status: 'SENT'}),
      alert({status: 'RECEIVED'}),
      alert({status: 'FAILED'}),
      alert({status: 'SENT'}),
    ];

    expect(deliveryStats(alerts)).toEqual({rate: 75, measured: 4, suppressed: 0});
  });

  it('counts per target, leaving suppressed and pending out of the rate', () => {
    const delivery = (status: DeliveryStatus): AlertDelivery => ({
      device_id: `d-${status}`,
      status,
      error_code: null,
      received_at: null,
    });
    const alerts = [
      alert({status: 'RECEIVED', deliveries: [delivery('RECEIVED'), delivery('FAILED')]}),
      alert({status: 'SENT', deliveries: [delivery('SENT'), delivery('PENDING')]}),
    ];

    expect(deliveryStats(alerts)).toEqual({rate: 67, measured: 3, suppressed: 0});
  });

  it('does not count an alert whose every target had notifications off as a failure', () => {
    const off: AlertDelivery = {device_id: 'd', status: 'SUPPRESSED', error_code: 'ALERT_006', received_at: null};
    const alerts = [
      alert({status: 'FAILED', deliveries: [off, {...off, device_id: 'e'}]}),
      alert({status: 'SENT'}),
    ];

    expect(deliveryStats(alerts)).toEqual({rate: 100, measured: 1, suppressed: 2});
  });
});

describe('matchesOutcome', () => {
  const mixed = alert({
    status: 'RECEIVED',
    deliveries: [
      {device_id: 'a', status: 'RECEIVED', error_code: null, received_at: '2026-09-01T15:00:05Z'},
      {device_id: 'b', status: 'SUPPRESSED', error_code: 'ALERT_006', received_at: null},
    ],
  });

  it('matches when any target had the outcome', () => {
    expect(matchesOutcome(mixed, 'RECEIVED')).toBe(true);
    expect(matchesOutcome(mixed, 'SUPPRESSED')).toBe(true);
    expect(matchesOutcome(mixed, 'FAILED')).toBe(false);
    expect(matchesOutcome(mixed, 'all')).toBe(true);
  });

  it('falls back to the overall status for an alert without deliveries', () => {
    const legacy = alert({status: 'FAILED'});

    expect(matchesOutcome(legacy, 'FAILED')).toBe(true);
    expect(matchesOutcome(legacy, 'SUPPRESSED')).toBe(false);
  });
});

describe('mostAlerted', () => {
  it('names the device targeted most often', () => {
    const alerts = [
      alert({target_devices: ['device-a']}),
      alert({target_devices: ['device-a', 'device-b']}),
      alert({target_devices: ['device-b']}),
      alert({target_devices: ['device-b']}),
    ];

    expect(mostAlerted(alerts, [device({device_id: 'device-b', device_name: 'Pixel 8'})])).toEqual(
      {name: 'Pixel 8', count: 3},
    );
  });

  it('is null when nothing has been alerted', () => {
    expect(mostAlerted([], [device()])).toBeNull();
  });
});

describe('targetNames', () => {
  it('keeps a removed device in the row instead of dropping it', () => {
    const names = targetNames(alert({target_devices: ['device-a', 'gone-1234-5678']}), [device()]);

    expect(names[0]).toBe('iPhone 15 Pro');
    expect(names[1]).toContain('Removed device');
  });
});

describe('sendAlert target limit (shared with the backend MAX_ALERT_TARGETS)', () => {
  it('matches the server cap of one device-list page', () => {
    expect(MAX_ALERT_TARGETS).toBe(100);
    expect(exceedsTargetLimit(ids(MAX_ALERT_TARGETS))).toBe(false);
    expect(exceedsTargetLimit(ids(MAX_ALERT_TARGETS + 1))).toBe(true);
    // An empty list is the whole network, which has no limit.
    expect(exceedsTargetLimit([])).toBe(false);
  });

  it('refuses an over-limit selection before any request, with a clear message', async () => {
    const requests = serveApi(() => ({status: 200}));

    await expect(sendAlert(ids(MAX_ALERT_TARGETS + 1))).rejects.toThrow(
      /at most 100 devices/,
    );
    expect(requests).toHaveLength(0);
  });

  it('sends a selection at the limit', async () => {
    const requests = serveApi(() => ({
      status: 200,
      content: {alert_id: 'alert-1', delivery_status: []},
    }));

    await sendAlert(ids(MAX_ALERT_TARGETS));

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(API_ROUTES.ALERT_SEND);
    expect(requests[0]?.body).toEqual({device_ids: ids(MAX_ALERT_TARGETS)});
  });
});

describe('targetDeliveries (FEAT-005)', () => {
  it('joins each target with its own delivery, keeping send order', () => {
    const logged = alert({
      target_devices: ['device-a', 'device-b', 'device-c'],
      deliveries: [
        {device_id: 'device-c', status: 'SUPPRESSED', error_code: 'ALERT_006', received_at: null},
        {device_id: 'device-a', status: 'RECEIVED', error_code: null, received_at: '2026-09-01T15:00:05Z'},
        {device_id: 'device-b', status: 'FAILED', error_code: 'ALERT_004', received_at: null},
      ],
    });

    const rows = targetDeliveries(logged, [device()]);

    expect(rows.map(row => [row.deviceId, row.status, row.errorCode])).toEqual([
      ['device-a', 'RECEIVED', null],
      ['device-b', 'FAILED', 'ALERT_004'],
      ['device-c', 'SUPPRESSED', 'ALERT_006'],
    ]);
    expect(rows[0]?.name).toBe('iPhone 15 Pro');
    expect(rows[0]?.receivedAt).toBe('2026-09-01T15:00:05Z');
    expect(rows[1]?.name).toMatch(/^Removed device/);
  });

  it('leaves the status unknown for an alert logged before deliveries existed', () => {
    const withEmpty = targetDeliveries(alert({deliveries: []}), [device()]);
    const fromOlderApi = targetDeliveries(alert(), [device()]);

    expect(withEmpty[0]?.status).toBeNull();
    expect(fromOlderApi[0]?.status).toBeNull();
  });
});

describe('summarizeSend', () => {
  it('counts reached, suppressed and failed targets apart', () => {
    expect(
      summarizeSend({
        alert_id: 'alert-1',
        status: 'SENT',
        delivery_status: [
          {device_id: 'a', device_name: 'A', status: 'SENT', error_code: null},
          {device_id: 'b', device_name: 'B', status: 'SUPPRESSED', error_code: 'ALERT_006'},
          {device_id: 'c', device_name: 'C', status: 'FAILED', error_code: 'ALERT_004'},
        ],
      }),
    ).toEqual({total: 3, reached: 1, suppressed: 1, failed: 1});
  });
});
