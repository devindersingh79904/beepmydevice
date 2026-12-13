import AsyncStorage from '@react-native-async-storage/async-storage';

import {coalesce, createMutex} from '../src/utils/serial';

import {colors} from '../src/styles/theme';
import {DEVICE_STRINGS, TIME_STRINGS} from '../src/constants/strings';
import type {Device} from '../src/types/device';
import {
  BATTERY_LOW_THRESHOLD,
  DEVICE_NAME_MAX_LENGTH,
  MS_PER_SECOND,
  STORAGE_KEYS,
} from '../src/utils/constants';
import {
  alertButtonLabel,
  isAlertable,
  formatDate,
  formatRelativeTime,
  getBatteryColor,
  getDeviceIcon,
  getDeviceTypeLabel,
  getStatusLabel,
  toRegisteredName,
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
    [DAY, 'Yesterday'],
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

  it("labels each status with the web dashboard's words (QUAL-004)", () => {
    expect(getStatusLabel('ONLINE')).toBe('Online');
    expect(getStatusLabel('OFFLINE')).toBe('Offline');
    expect(getStatusLabel('UNKNOWN')).toBe('Off network');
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
    expect(isAlertable({status: 'ONLINE'})).toBe(true);
    // OFFLINE: a push still reaches a phone that stopped heartbeating.
    expect(isAlertable({status: 'OFFLINE'})).toBe(true);
    // UNKNOWN: it answered from a different WiFi MAC.
    expect(isAlertable({status: 'UNKNOWN'})).toBe(false);
  });

  it('an ONLINE guest is alertable, exactly like an owned device', () => {
    const guest = buildDevice({is_guest: true, status: 'ONLINE'});

    expect(isAlertable(guest)).toBe(true);
    expect(isAlertable(guest)).toBe(true);
  });

  it('an OFFLINE guest is still alertable, for the usual reason', () => {
    expect(isAlertable(buildDevice({is_guest: true, status: 'OFFLINE'}))).toBe(
      true,
    );
  });

  it('a guest that moved to another network is not', () => {
    expect(isAlertable(buildDevice({is_guest: true, status: 'UNKNOWN'}))).toBe(
      false,
    );
  });

  it('an owned ONLINE device can be alerted', () => {
    expect(isAlertable(buildDevice({status: 'ONLINE'}))).toBe(true);
  });

  it.each([
    ['ONLINE', true],
    ['OFFLINE', true],
    ['UNKNOWN', false],
  ] as const)(
    'decides a %s target by status alone, whoever owns it (D12)',
    (status, expected) => {
      for (const is_guest of [true, false]) {
        expect(isAlertable(buildDevice({is_guest, status}))).toBe(expected);
      }
    },
  );
});

describe('alertButtonLabel (QUAL-022)', () => {
  it('says Send alert for a device that can be beeped', () => {
    expect(alertButtonLabel({status: 'OFFLINE'})).toBe(
      DEVICE_STRINGS.SEND_ALERT,
    );
  });

  it('says why when it cannot', () => {
    expect(alertButtonLabel({status: 'UNKNOWN'})).toBe(
      DEVICE_STRINGS.ON_ANOTHER_NETWORK,
    );
  });
});

describe('toRegisteredName (DB-014)', () => {
  it('keeps the name the OS reports, trimmed', () => {
    expect(toRegisteredName('  Kitchen phone ', 'Pixel 8', 'android')).toBe(
      'Kitchen phone',
    );
  });

  it('falls back to the model, then to the kind of device', () => {
    expect(toRegisteredName('  ', 'Pixel 8', 'android')).toBe('Pixel 8');
    expect(toRegisteredName('', '', 'android')).toBe(
      DEVICE_STRINGS.TYPE_LABEL.android,
    );
  });

  it('cuts a name to the column length', () => {
    expect(
      toRegisteredName('x'.repeat(DEVICE_NAME_MAX_LENGTH + 10), '', 'ios'),
    ).toHaveLength(DEVICE_NAME_MAX_LENGTH);
  });

  it('cuts by code point, never splitting an emoji at the boundary', () => {
    const emoji = '\u{1F4F1}';
    const reported = 'x'.repeat(DEVICE_NAME_MAX_LENGTH - 1) + emoji + emoji;

    const name = toRegisteredName(reported, '', 'ios');

    expect(Array.from(name)).toHaveLength(DEVICE_NAME_MAX_LENGTH);
    expect(name.endsWith(emoji)).toBe(true);
    expect(name).not.toMatch(/[\uD800-\uDBFF]$/);
  });
});

/**
 * QUAL-029: relative time and status words are mirrored in the web
 * dashboard. The web may keep them in utils or in its strings module, so the
 * guard reads both and checks every mobile word is there.
 */
describe('mirrored copy (QUAL-029)', () => {
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const webSource = [
    'src/utils/format.ts',
    'src/utils/constants.ts',
    'src/constants/strings.ts',
  ]
    .map(file => path.join(__dirname, '..', '..', 'web', file))
    .filter(file => fs.existsSync(file))
    .map(file => fs.readFileSync(file, 'utf8'))
    .join('\n');

  it.each([
    TIME_STRINGS.NEVER,
    TIME_STRINGS.JUST_NOW,
    'min ago',
    TIME_STRINGS.hoursAgo(1),
    'hours ago',
    TIME_STRINGS.daysAgo(1),
    'days ago',
    ...Object.values(DEVICE_STRINGS.STATUS_LABEL),
  ])('the web says "%s" too', word => {
    expect(webSource).toContain(word);
  });

  it.each([
    // DeviceType, DeviceStatus, DeliveryStatus, DiscoverySource.
    'ios',
    'android',
    'windows',
    'macos',
    'ONLINE',
    'OFFLINE',
    'UNKNOWN',
    'PENDING',
    'SENT',
    'RECEIVED',
    'FAILED',
    'SUPPRESSED',
    'MDNS',
    'SWEEP',
  ])('the web types hold %s too', value => {
    const models = fs.readFileSync(
      path.join(__dirname, '..', '..', 'web', 'src', 'types', 'models.ts'),
      'utf8',
    );
    expect(models).toContain(`'${value}'`);
  });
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
    [
      'a status frame with no device',
      {type: 'device_status', status: 'ONLINE'},
    ],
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
        {
          device_id: 'd1',
          status: 'RECEIVED' as const,
          error_code: null,
          received_at: '',
        },
        {
          device_id: 'd2',
          status: 'SUPPRESSED' as const,
          error_code: 'ALERT_006',
          received_at: null,
        },
      ],
    };
    expect(deliveryFor(alert, 'd1')).toBe('RECEIVED');
    expect(deliveryFor(alert, 'd2')).toBe('SUPPRESSED');
    expect(deliveryFor({...alert, deliveries: undefined}, 'd2')).toBe(
      'RECEIVED',
    );
  });
});
