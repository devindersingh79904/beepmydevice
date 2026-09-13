/** The design system must not fork: `tokens.css` must match `frontend/src/styles/colors.ts`. */

import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

import {describe, expect, it} from 'vitest';

// Not `import.meta.url`: under jsdom it is an http:// URL.
const root = process.cwd();

const tokensCss = readFileSync(resolve(root, 'src/styles/tokens.css'), 'utf8');

const mobileColors = readFileSync(
  resolve(root, '../frontend/src/styles/colors.ts'),
  'utf8',
);

/** Every `--name: #value;` in the token sheet, lowercased. */
function cssVariables(source: string): Map<string, string> {
  const found = new Map<string, string>();
  const pattern = /--([a-z0-9-]+):\s*(#[0-9a-f]{3,8})\s*;/gi;
  let match = pattern.exec(source);
  while (match !== null) {
    found.set(match[1] as string, (match[2] as string).toLowerCase());
    match = pattern.exec(source);
  }
  return found;
}

/** Every `name: '#value',` in the mobile palette, lowercased. */
function tsColors(source: string): Map<string, string> {
  const found = new Map<string, string>();
  const pattern = /([A-Za-z0-9]+):\s*'(#[0-9a-fA-F]{3,8})'/g;
  let match = pattern.exec(source);
  while (match !== null) {
    found.set(match[1] as string, (match[2] as string).toLowerCase());
    match = pattern.exec(source);
  }
  return found;
}

const css = cssVariables(tokensCss);
const mobile = tsColors(mobileColors);

/** CSS variable to mobile palette key, for the values that must agree. */
const SHARED: Record<string, string> = {
  'color-bg': 'background',
  'color-surface': 'surface',
  'color-text': 'textPrimary',
  'color-divider': 'divider',
  // Mobile `primary` is a reference, not a literal; asserted separately below.
  'color-accent': 'accent500',
  'color-accent-100': 'accent100',
  'color-accent-200': 'accent200',
  'color-accent-300': 'accent300',
  'color-accent-400': 'accent400',
  'color-accent-500': 'accent500',
  'color-accent-600': 'accent600',
  'color-accent-700': 'accent700',
  'color-accent-800': 'accent800',
  'color-accent-900': 'accent900',
  'color-neutral-100': 'neutral100',
  'color-neutral-200': 'neutral200',
  'color-neutral-300': 'neutral300',
  'color-neutral-400': 'neutral400',
  'color-neutral-500': 'neutral500',
  'color-neutral-600': 'neutral600',
  'color-neutral-700': 'neutral700',
  'color-neutral-800': 'neutral800',
  'color-neutral-900': 'neutral900',
};

describe('design tokens', () => {
  it('parses both palettes', () => {
    expect(css.size).toBeGreaterThan(20);
    expect(mobile.size).toBeGreaterThan(20);
  });

  it.each(Object.entries(SHARED))(
    '--%s matches the mobile palette',
    (variable, mobileKey) => {
      const webValue = css.get(variable);
      const mobileValue = mobile.get(mobileKey);

      expect(webValue, `--${variable} is missing from tokens.css`).toBeDefined();
      expect(
        mobileValue,
        `${mobileKey} is missing from frontend/src/styles/colors.ts`,
      ).toBeDefined();
      expect(webValue).toBe(mobileValue);
    },
  );

  it('keeps the mobile palette aliasing primary to the base accent', () => {
    expect(mobileColors).toMatch(/primary:\s*accent\.accent500/);
  });

  it('rounds no corner', () => {
    const radii = tokensCss.match(/--radius-[a-z]+:\s*([^;]+);/g) ?? [];
    expect(radii.length).toBeGreaterThan(0);
    for (const radius of radii) {
      expect(radius).toContain('0px');
    }
  });
});
