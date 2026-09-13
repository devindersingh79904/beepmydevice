/**
 * `react-native-network-info` on the web. No browser exposes a BSSID, and the
 * BSSID is the alert group's identity, so `getBSSID()` must stay null: a fake
 * MAC would join this browser to a network it is not on.
 */

import {getLogger} from '../../src/utils/logger';

const logger = getLogger('network-info.web');

let warned = false;

function warnOnce(): void {
  if (warned) {
    return;
  }
  warned = true;
  logger.warn(
    'No WiFi BSSID is available in a browser, so this client cannot join a ' +
      'network alert group or register as a device. Signing in and sending ' +
      'alerts still work.',
  );
}

export const NetworkInfo = {
  getBSSID: async (): Promise<string | null> => {
    warnOnce();
    return null;
  },

  getSSID: async (): Promise<string | null> => {
    warnOnce();
    return null;
  },
};

export default {NetworkInfo};
