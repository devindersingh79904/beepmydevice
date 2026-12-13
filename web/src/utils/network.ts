/** Presentation of the network record (FEAT-009). */

import {COMMON_STRINGS, NETWORK_STRINGS} from '@/constants/strings';
import type {NetworkRecord} from '@/types/models';

/**
 * What to call a network: the admin's name for it, else its WiFi name, else
 * "Unnamed network"; an em dash while there is none.
 */
export function networkLabel(network: NetworkRecord | null): string {
  if (network === null) {
    return COMMON_STRINGS.NO_VALUE;
  }
  const name = network.name?.trim() ?? '';
  if (name !== '') {
    return name;
  }
  const ssid = network.ssid?.trim() ?? '';
  return ssid !== '' ? ssid : NETWORK_STRINGS.UNNAMED;
}
