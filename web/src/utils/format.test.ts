/** Relative time, worded as the mobile app words it (QUAL-029). */

import {describe, expect, it} from 'vitest';

import {TIME_STRINGS} from '@/constants/strings';
import {DAY_MS, HOUR_MS, MINUTE_MS} from '@/utils/constants';
import {count, relativeTime} from '@/utils/format';

const NOW = Date.parse('2026-12-13T12:00:00Z');

function ago(ms: number): string {
  return relativeTime(new Date(NOW - ms).toISOString(), NOW);
}

describe('relativeTime', () => {
  it('says never, unknown and just now', () => {
    expect(relativeTime(null, NOW)).toBe(TIME_STRINGS.NEVER);
    expect(relativeTime('not a date', NOW)).toBe(TIME_STRINGS.UNKNOWN);
    expect(ago(MINUTE_MS - 1)).toBe(TIME_STRINGS.JUST_NOW);
  });

  it('counts minutes, hours and days', () => {
    expect(ago(5 * MINUTE_MS)).toBe('5 min ago');
    expect(ago(HOUR_MS)).toBe('1 hour ago');
    expect(ago(3 * HOUR_MS)).toBe('3 hours ago');
    expect(ago(DAY_MS)).toBe('Yesterday');
    expect(ago(4 * DAY_MS)).toBe('4 days ago');
  });
});

describe('count', () => {
  it('uses the singular for one and the plural otherwise', () => {
    expect(count(1, ['push', 'pushes'])).toBe('1 push');
    expect(count(0, ['push', 'pushes'])).toBe('0 pushes');
  });
});
