import AsyncStorage from '@react-native-async-storage/async-storage';

import {coalesce, createMutex} from '../src/utils/serial';

import {colors} from '../src/styles/theme';
import type {Device} from '../src/types/device';
import {
  BATTERY_LOW_THRESHOLD,
  MS_PER_SECOND,
  STORAGE_KEYS,
} from '../src/utils/constants';
import {
  canReceiveAlert,
  canSendAlertTo,
  formatDate,
  formatRelativeTime,
  getBatteryColor,
  getDeviceIcon,
  getDeviceTypeLabel,
  getStatusColor,
  getStatusPalette,
  isVersionBelow,
  normalizeMacAddress,
  parseStatusFrame,
  applyStatusUpdate,
  alertOutcome,
  deliveryFor,
} from '../src/utils/helpers';
import {clearAll, getItem, removeItem, setItem} from '../src/utils/storage';

const MINUTE = 60;
const HOUR = MINUTE * 60;
const DAY = HOUR * 24;

/** An ISO timestamp `secondsAgo` in the past. */
function ago(secondsAgo: number): string {
  return new Date(Date.now() - secondsAgo * MS_PER_SECOND).toISOString();
}

function buildDevice(overrides: Partial<Device> = {}): Device {
  return {
    device_id: 'device-1',
    device_name: 'Pixel 8',
    device_type: 'android',
    device_os_version: '14',
    battery_level: 50,
    status: 'ONLINE',
    last_heartbeat: null,
    created_at: new Date().toISOString(),
    is_guest: false,
    ...overrides,
  };
}

describe('formatRelativeTime', () => {
  it('reports a device that has never checked in', () => {
    expect(formatRelativeTime(null)).toBe('Never');
  });

  it('reports an unparseable timestamp without throwing', () => {
    expect(formatRelativeTime('not-a-date')).toBe('Unknown');
  });

  it.each([
    [30, 'Just now'],
    [2 * MINUTE, '2 min ago'],
    [HOUR, '1 hour ago'],
    [3 * HOUR, '3 hours ago'],
    [DAY, '1 day ago'],
    [3 * DAY, '3 days ago'],
  ])('formats %i seconds ago as "%s"', (seconds, expected) => {
    expect(formatRelativeTime(ago(seconds))).toBe(expected);
  });
});

describe('formatDate', () => {
  it('returns Unknown for null and for junk', () => {
    expect(formatDate(null)).toBe('Unknown');
    expect(formatDate('not-a-date')).toBe('Unknown');
  });

  it('formats a real timestamp', () => {
    expect(formatDate('2026-08-30T12:00:00Z')).toContain('2026');
  });
});

describe('device labels', () => {
  it.each([
    ['ios', 'smartphone', 'iOS Phone'],
    ['android', 'smartphone', 'Android Phone'],
    ['macos', 'monitor', 'Mac Computer'],
    ['windows', 'monitor', 'Windows PC'],
  ])('maps %s to its icon and label', (type, icon, label) => {
    expect(getDeviceIcon(type as Device['device_type'])).toBe(icon);
    expect(getDeviceTypeLabel(type as Device['device_type'])).toBe(label);
  });
});

describe('getStatusPalette', () => {
  it('gives each status its own foreground', () => {
    const online = getStatusPalette('ONLINE').text;
    const offline = getStatusPalette('OFFLINE').text;
    const unknown = getStatusPalette('UNKNOWN').text;

    expect(new Set([online, offline, unknown]).size).toBe(3);
  });

  it('getStatusColor returns the palette foreground', () => {
    expect(getStatusColor('ONLINE')).toBe(getStatusPalette('ONLINE').text);
  });
});

describe('getBatteryColor', () => {
  it('uses the neutral text colour when there is no battery', () => {
    expect(getBatteryColor(null)).toBe(colors.textSecondary);
  });

  it('calls out a low battery and leaves the rest as plain ink', () => {
    expect(getBatteryColor(BATTERY_LOW_THRESHOLD)).toBe(colors.batteryLow);
    expect(getBatteryColor(BATTERY_LOW_THRESHOLD + 1)).toBe(
      colors.batteryNormal,
    );
  });
});

describe('alert eligibility', () => {
  it('excludes only devices that moved to another network', () => {
    expect(canReceiveAlert('ONLINE')).toBe(true);
    // OFFLINE: a push still reaches a phone that stopped heartbeating.
    expect(canReceiveAlert('OFFLINE')).toBe(true);
    // UNKNOWN: it answered from a different WiFi MAC.
    expect(canReceiveAlert('UNKNOWN')).toBe(false);
  });

  it('an ONLINE guest is alertable, exactly like an owned device', () => {
    const guest = buildDevice({is_guest: true, status: 'ONLINE'});

    expect(canReceiveAlert(guest.status)).toBe(true);
    expect(canSendAlertTo(guest)).toBe(true);
  });

  it('an OFFLINE guest is still alertable, for the usual reason', () => {
    expect(
      canSendAlertTo(buildDevice({is_guest: true, status: 'OFFLINE'})),
    ).toBe(true);
  });

  it('a guest that moved to another network is not', () => {
    expect(
      canSendAlertTo(buildDevice({is_guest: true, status: 'UNKNOWN'})),
    ).toBe(false);
  });

  it('an owned ONLINE device can be alerted', () => {
    expect(canSendAlertTo(buildDevice({status: 'ONLINE'}))).toBe(true);
  });

  it.each([
    ['ONLINE', true],
    ['OFFLINE', true],
    ['UNKNOWN', false],
  ] as const)(
    'decides a %s target by status alone, whoever owns it (D12)',
    (status, expected) => {
      for (const is_guest of [true, false]) {
        expect(canSendAlertTo(buildDevice({is_guest, status}))).toBe(expected);
      }
    },
  );
});

describe('normalizeMacAddress', () => {
  it.each([
    ['00:1a:2b:3c:4d:5e', '00:1A:2B:3C:4D:5E'],
    ['00-1a-2b-3c-4d-5e', '00:1A:2B:3C:4D:5E'],
    ['001A2B3C4D5E', '00:1A:2B:3C:4D:5E'],
  ])('normalises %s', (input, expected) => {
    expect(normalizeMacAddress(input)).toBe(expected);
  });

  it('leaves an unrecognisable value alone rather than inventing a MAC', () => {
    expect(normalizeMacAddress('nonsense')).toBe('NONSENSE');
  });
});

describe('storage', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('round-trips a value', async () => {
    await setItem(STORAGE_KEYS.DEVICE_ID, 'device-1');

    await expect(getItem<string>(STORAGE_KEYS.DEVICE_ID)).resolves.toBe(
      'device-1',
    );
  });

  it('returns null for a missing key', async () => {
    await expect(getItem(STORAGE_KEYS.USER)).resolves.toBeNull();
  });

  it('treats an unreadable value as absent instead of crashing', async () => {
    await AsyncStorage.setItem(STORAGE_KEYS.USER, '{not valid json');

    await expect(getItem(STORAGE_KEYS.USER)).resolves.toBeNull();
  });

  it('removes one key', async () => {
    await setItem(STORAGE_KEYS.DEVICE_ID, 'device-1');

    await removeItem(STORAGE_KEYS.DEVICE_ID);

    await expect(getItem(STORAGE_KEYS.DEVICE_ID)).resolves.toBeNull();
  });

  it('clears only this app namespaced keys on logout', async () => {
    await setItem(STORAGE_KEYS.USER, {email: 'a@b.c'});
    await AsyncStorage.setItem('some-library-key', 'keep-me');

    await clearAll();

    await expect(getItem(STORAGE_KEYS.USER)).resolves.toBeNull();
    // AsyncStorage.clear() would have taken this too.
    await expect(AsyncStorage.getItem('some-library-key')).resolves.toBe(
      'keep-me',
    );
  });
});

describe('serial', () => {
  it('runs tasks one at a time, in order, past a failure', async () => {
    const mutex = createMutex();
    const order: string[] = [];
    const slow = mutex(async () => {
      await new Promise(resolve => setTimeout(resolve, 5));
      order.push('first');
      throw new Error('boom');
    });
    const second = mutex(async () => {
      order.push('second');
      return 2;
    });

    await expect(slow).rejects.toThrow('boom');
    await expect(second).resolves.toBe(2);
    expect(order).toEqual(['first', 'second']);
  });

  it('queues one rerun for every call made while a run is out, and drops none', async () => {
    let runs = 0;
    let release: () => void = () => undefined;
    const run = coalesce(async () => {
      runs += 1;
      if (runs === 1) {
        await new Promise<void>(resolve => {
          release = resolve;
        });
      }
    });

    const first = run();
    await Promise.resolve();
    const second = run();
    const third = run();
    expect(second).toBe(third);
    release();
    await Promise.all([first, second, third]);

    expect(runs).toBe(2);
  });
});

describe('parseStatusFrame (PLAY-027)', () => {
  it('accepts a full device_status frame', () => {
    const frame = {
      type: 'device_status',
      device_id: 'd1',
      status: 'OFFLINE',
      battery: 40,
      timestamp: '2026-12-13T10:00:00Z',
    };
    expect(parseStatusFrame(frame)).toEqual(frame);
  });

  it.each([
    ['a string', 'device_status'],
    ['null', null],
    ['an array', [{type: 'device_status'}]],
    ['an unknown type', {type: 'hello', device_id: 'd1'}],
    ['a status frame with no device', {type: 'device_status', status: 'ONLINE'}],
    ['a numeric device id', {type: 'device_status', device_id: 7}],
  ])('drops %s', (_label, raw) => {
    expect(parseStatusFrame(raw)).toBeNull();
  });

  it('reads fields of the wrong type as unchanged', () => {
    expect(
      parseStatusFrame({
        type: 'device_status',
        device_id: 'd1',
        status: 'ASLEEP',
        battery: Number.NaN,
        timestamp: 12,
      }),
    ).toEqual({
      type: 'device_status',
      device_id: 'd1',
      status: null,
      battery: null,
      timestamp: null,
    });
  });

  it('accepts a subscribed frame, which is about no device', () => {
    expect(parseStatusFrame({type: 'subscribed'})).toEqual({
      type: 'subscribed',
      device_id: null,
      status: null,
      battery: null,
      timestamp: null,
    });
  });

  it('keeps the last heartbeat when an ONLINE frame has no timestamp', () => {
    const device = {
      device_id: 'd1',
      status: 'OFFLINE',
      last_heartbeat: '2026-12-13T09:00:00Z',
      battery_level: 50,
    } as Device;
    const patched = applyStatusUpdate([device], {
      type: 'device_status',
      device_id: 'd1',
      status: 'ONLINE',
      battery: null,
      timestamp: null,
    });
    expect(patched?.[0].status).toBe('ONLINE');
    expect(patched?.[0].last_heartbeat).toBe('2026-12-13T09:00:00Z');
  });
});

describe('isVersionBelow (PLAY-045)', () => {
  it.each([
    ['1.0.0', '1.0.1', true],
    ['1.0.9', '1.1.0', true],
    ['1.9.9', '2.0.0', true],
    ['1.0.0', '1.0.0', false],
    ['1.2.0', '1.1.9', false],
    ['2.0.0', '1.99.99', false],
    ['1.0.0-beta.1', '1.0.1', true],
    ['v1.0.0', '1.0.0', false],
    ['1.10.0', '1.9.0', false],
  ])('%s below %s is %s', (current, minimum, expected) => {
    expect(isVersionBelow(current, minimum)).toBe(expected);
  });

  it.each([['1.0'], [''], ['latest'], ['1.0.0.0']])(
    'never prompts on an unreadable minimum %p',
    minimum => {
      expect(isVersionBelow('1.0.0', minimum)).toBe(false);
    },
  );
});

describe('logger levels (PLAY-025)', () => {
  const {getLogger, minimumLogLevel} =
    require('../src/utils/logger') as typeof import('../src/utils/logger');
  const globals = globalThis as unknown as {__DEV__: boolean};

  it('keeps every level in development and warnings up in release', () => {
    expect(minimumLogLevel(true)).toBe('DEBUG');
    expect(minimumLogLevel(false)).toBe('WARNING');
  });

  it('writes no debug or info line in a release build', () => {
    const wasDev = globals.__DEV__;
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    globals.__DEV__ = false;
    try {
      const logger = getLogger('test');
      logger.debug('debug line');
      logger.info('info line');
      logger.warn('warn line');
      expect(log).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      globals.__DEV__ = wasDev;
      log.mockRestore();
      warn.mockRestore();
    }
  });
});

describe('alert outcomes (FEAT-004/005, ALERT_006)', () => {
  const delivery = (status: string): never =>
    ({device_id: 'd', device_name: null, status, error_code: null}) as never;

  it.each([
    [['SENT'], 'sent'],
    [['FAILED', 'RECEIVED'], 'sent'],
    [['PENDING'], 'sent'],
    [['SUPPRESSED'], 'suppressed'],
    [['FAILED', 'SUPPRESSED'], 'suppressed'],
    [['FAILED'], 'failed'],
    [[], 'failed'],
  ])('%p is %p', (statuses, expected) => {
    expect(alertOutcome(statuses.map(delivery))).toBe(expected);
  });

  it("reads a device's own delivery, falling back to the alert's status", () => {
    const alert = {
      alert_id: 'a1',
      target_devices: ['d1', 'd2'],
      status: 'RECEIVED' as const,
      created_at: '',
      deliveries: [
        {device_id: 'd1', status: 'RECEIVED' as const, error_code: null, received_at: ''},
        {device_id: 'd2', status: 'SUPPRESSED' as const, error_code: 'ALERT_006', received_at: null},
      ],
    };
    expect(deliveryFor(alert, 'd1')).toBe('RECEIVED');
    expect(deliveryFor(alert, 'd2')).toBe('SUPPRESSED');
    expect(deliveryFor({...alert, deliveries: undefined}, 'd2')).toBe('RECEIVED');
  });
});
