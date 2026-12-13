/** What a network is called (FEAT-009). */

import {describe, expect, it} from 'vitest';

import {COMMON_STRINGS, NETWORK_STRINGS} from '@/constants/strings';
import {makeNetwork} from '@/test/fixtures';
import {networkLabel} from '@/utils/network';

describe('networkLabel', () => {
  it("prefers the admin's name, then the WiFi name, then says it has none", () => {
    expect(networkLabel(makeNetwork({name: 'Cabin', ssid: 'Cabin-5G'}))).toBe('Cabin');
    expect(networkLabel(makeNetwork({name: '  ', ssid: 'Cabin-5G'}))).toBe('Cabin-5G');
    expect(networkLabel(makeNetwork({name: null, ssid: null}))).toBe(NETWORK_STRINGS.UNNAMED);
  });

  it('is an em dash while there is no network', () => {
    expect(networkLabel(null)).toBe(COMMON_STRINGS.NO_VALUE);
  });
});
