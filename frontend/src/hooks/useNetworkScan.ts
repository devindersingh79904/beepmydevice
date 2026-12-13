/**
 * Scans this WiFi from the phone (the cloud API cannot see the home network)
 * and reports what it found. Never automatic.
 */

import {useCallback, useRef, useState} from 'react';

import {isApiErrorArray} from '@services/api';
import * as deviceService from '@services/device';
import {scanNetwork} from '@services/discovery';
import {getLogger} from '@utils/logger';

const logger = getLogger('use-network-scan');

export interface UseNetworkScanResult {
  isScanning: boolean;
  /**
   * Devices recorded, or null if the scan could not run (not the same as 0).
   * A refusal from the server is thrown as its ApiError[], so the banner can
   * say why (FE-014), rather than a generic "could not scan".
   */
  scan: () => Promise<number | null>;
}

export function useNetworkScan(): UseNetworkScanResult {
  const [isScanning, setScanning] = useState(false);
  const inFlight = useRef(false);

  const scan = useCallback(async (): Promise<number | null> => {
    if (inFlight.current) {
      return null;
    }
    inFlight.current = true;
    setScanning(true);

    try {
      // Read first: the server refuses a scan without the admin's network MAC.
      const wifiMac = await deviceService.getWifiMacAddress();
      if (wifiMac === null) {
        logger.warn('No WiFi MAC available; cannot scan');
        return null;
      }

      const found = await scanNetwork();
      return await deviceService.submitScan(wifiMac, found);
    } catch (error) {
      if (isApiErrorArray(error)) {
        throw error;
      }
      logger.error('Network scan failed', error);
      return null;
    } finally {
      inFlight.current = false;
      setScanning(false);
    }
  }, []);

  return {isScanning, scan};
}
