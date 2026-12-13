/** Device list state, kept live by the status WebSocket. */

import {useContext} from 'react';

import {DeviceContext} from '@context/DeviceContext';
import type {Device} from '@/types/device';

export interface UseDevicesResult {
  devices: Device[];
  /** Null until resolved, or while location permission is denied. */
  networkName: string | null;
  isLoading: boolean;
  isRefreshing: boolean;
  refresh: () => Promise<void>;
  /** True once the server removed it; a refusal goes to the banner. */
  removeDevice: (deviceId: string) => Promise<boolean>;
}

export function useDevices(): UseDevicesResult {
  const context = useContext(DeviceContext);
  if (context === undefined) {
    throw new Error('useDevices must be used inside a DeviceProvider');
  }
  return context;
}
