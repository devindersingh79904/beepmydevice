/**
 * Copies that exist in both apps must not drift (QUAL-029), like the palette
 * in `styles/tokens.test.ts`: this reads the mobile sources and fails if a
 * mirrored value differs.
 */

import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

import {describe, expect, it} from 'vitest';

import {TIME_STRINGS} from '@/constants/strings';

// Not `import.meta.url`: under jsdom it is an http:// URL.
const root = process.cwd();

function mobile(path: string): string {
  return readFileSync(resolve(root, '../frontend/src', path), 'utf8');
}

/** The literal members of `export type Name = 'A' | 'B';`, in order. */
function unionMembers(source: string, name: string): string[] {
  const match = new RegExp(`export type ${name}\\s*=([^;]+);`).exec(source);
  if (match === null) {
    throw new Error(`type ${name} not found`);
  }
  return [...(match[1] as string).matchAll(/'([^']+)'/g)].map(member => member[1] as string);
}

describe('mirrored with the mobile app', () => {
  it('words relative time the same (formatRelativeTime)', () => {
    // Wherever the mobile copy lives, helpers or strings, it must say the same.
    const source = mobile('utils/helpers.ts') + mobile('constants/strings.ts');
    const words = [
      TIME_STRINGS.NEVER,
      TIME_STRINGS.JUST_NOW,
      TIME_STRINGS.minutesAgo(2).replace('2', ''),
      TIME_STRINGS.hoursAgo(1),
      TIME_STRINGS.hoursAgo(2).replace('2', ''),
      TIME_STRINGS.daysAgo(1),
      TIME_STRINGS.daysAgo(2).replace('2', ''),
    ];
    for (const word of words) {
      expect(source, `mobile copy lacks "${word}"`).toContain(word.trim());
    }
  });

  it('types the shared enums with the same members', () => {
    const web = readFileSync(resolve(root, 'src/types/models.ts'), 'utf8');
    const app = mobile('types/device.ts');
    for (const name of ['DeviceType', 'DeviceStatus', 'AlertStatus', 'DeliveryStatus']) {
      expect(unionMembers(app, name), name).toEqual(unionMembers(web, name));
    }
  });
});
