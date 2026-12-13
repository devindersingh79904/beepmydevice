/** Per-device outcomes, send status fallback and the Alerts filters (`utils/alerts.ts`). */

import {describe, expect, it} from 'vitest';

import {makeAlert} from '@/test/fixtures';
import {NO_ALERT_FILTERS, deliveryFor, filterAlerts, overallStatus, summarizeSend} from '@/utils/alerts';
import {DAY_MS} from '@/utils/constants';

const NOW = Date.parse('2026-12-13T12:00:00Z');

describe('deliveryFor (FEAT-013)', () => {
  it("finds one device's own delivery", () => {
    const alert = makeAlert({
      target_devices: ['a', 'b'],
      deliveries: [
        {device_id: 'a', status: 'FAILED', error_code: 'ALERT_004', received_at: null},
        {device_id: 'b', status: 'RECEIVED', error_code: null, received_at: '2026-12-05T12:00:05Z'},
      ],
    });
    expect(deliveryFor(alert, 'b')?.status).toBe('RECEIVED');
    expect(deliveryFor(alert, 'a')?.error_code).toBe('ALERT_004');
  });

  it('is null for an alert without per-device records', () => {
    expect(deliveryFor(makeAlert({deliveries: []}), 'device-1')).toBeNull();
    expect(deliveryFor(makeAlert({deliveries: undefined}), 'device-1')).toBeNull();
  });
});

describe('overallStatus', () => {
  it("uses the server's status when sent, and works it out from an older API's targets", () => {
    const reached = {alert_id: 'x', delivery_status: [{device_id: 'a', device_name: null, status: 'SENT' as const, error_code: null}]};
    const none = {alert_id: 'x', delivery_status: [{device_id: 'a', device_name: null, status: 'FAILED' as const, error_code: null}]};
    expect(overallStatus({...none, status: 'RECEIVED'}, summarizeSend(none))).toBe('RECEIVED');
    expect(overallStatus(reached, summarizeSend(reached))).toBe('SENT');
    expect(overallStatus(none, summarizeSend(none))).toBe('FAILED');
  });
});

describe('filterAlerts', () => {
  const recent = makeAlert({alert_id: 'recent', created_at: new Date(NOW - DAY_MS).toISOString()});
  const old = makeAlert({
    alert_id: 'old',
    target_devices: ['device-2'],
    created_at: new Date(NOW - 10 * DAY_MS).toISOString(),
    status: 'FAILED',
  });

  it('keeps everything with no filter', () => {
    expect(filterAlerts([recent, old], NO_ALERT_FILTERS, NOW)).toHaveLength(2);
  });

  it('narrows by date range, device and outcome together', () => {
    const ids = (filters: Partial<typeof NO_ALERT_FILTERS>): string[] =>
      filterAlerts([recent, old], {...NO_ALERT_FILTERS, ...filters}, NOW).map(a => a.alert_id);
    expect(ids({range: '7'})).toEqual(['recent']);
    expect(ids({range: '30'})).toEqual(['recent', 'old']);
    expect(ids({deviceId: 'device-2'})).toEqual(['old']);
    expect(ids({status: 'FAILED'})).toEqual(['old']);
    expect(ids({status: 'FAILED', range: '7'})).toEqual([]);
  });
});
