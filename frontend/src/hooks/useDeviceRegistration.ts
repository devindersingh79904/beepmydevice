/** Registers this device and keeps its heartbeat going. */

import {useCallback, useEffect, useRef, useState} from 'react';
import DeviceInfo from 'react-native-device-info';

import * as deviceService from '@services/device';
import {HEARTBEAT_INTERVAL_MS, STORAGE_KEYS} from '@utils/constants';
import {getLogger} from '@utils/logger';
import {getItem, removeItem} from '@utils/storage';

const logger = getLogger('use-device-registration');

/** Distinct from both a user ID and null, which means signed out. */
const UNSET_USER = Symbol('unset-user');

export interface UseDeviceRegistrationResult {
  deviceId: string | null;
  /** True when the WiFi BSSID could not be read; the UI must ask for location. */
  needsLocationPermission: boolean;
}

/**
 * @param isPushReady - Wait for this, or the phone registers without and then
 *   with a token, and appears twice.
 * @param isAuthReady - False while the session is restored and `userId` is
 *   null even for a signed-in user.
 */
export function useDeviceRegistration(
  pushToken: string | null,
  isPushReady: boolean,
  userId: string | null,
  isAuthReady: boolean,
): UseDeviceRegistrationResult {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [needsLocationPermission, setNeedsLocationPermission] = useState(false);
  const heartbeatTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  // A ref, not state: two calls in one render would both read stale state.
  const isRegistering = useRef(false);
  const previousUserId = useRef<string | null | typeof UNSET_USER>(UNSET_USER);
  const registeredMac = useRef<string | null>(null);

  const register = useCallback(async (): Promise<void> => {
    if (isRegistering.current) {
      return;
    }
    isRegistering.current = true;
    try {
      const wifiMac = await deviceService.getWifiMacAddress();
      if (wifiMac === null) {
        setNeedsLocationPermission(true);
        return;
      }
      setNeedsLocationPermission(false);

      const registeredId = await deviceService.registerDevice({
        device_name: await DeviceInfo.getDeviceName(),
        device_type: deviceService.detectDeviceType(),
        device_os_version: DeviceInfo.getSystemVersion(),
        // Survives a reinstall, which the push token does not.
        install_id: await DeviceInfo.getUniqueId(),
        push_token: pushToken ?? '',
        wifi_mac: wifiMac,
        network_name: (await deviceService.getWifiNetworkName()) ?? undefined,
      });
      setDeviceId(registeredId);
      registeredMac.current = wifiMac;
    } catch (error) {
      logger.error('Could not register this device', error);
    } finally {
      isRegistering.current = false;
    }
  }, [pushToken]);

  useEffect(() => {
    if (!isPushReady || !isAuthReady) {
      return;
    }

    // Sequential, so retiring the old row cannot race the new registration.
    const settle = async (): Promise<void> => {
      const stored = await getItem<string>(STORAGE_KEYS.DEVICE_ID);
      const previous = previousUserId.current;
      const isFirstRun = previous === UNSET_USER;
      const hasChanged = !isFirstRun && previous !== userId;
      previousUserId.current = userId;

      if (hasChanged) {
        setDeviceId(null);
        registeredMac.current = null;
        await removeItem(STORAGE_KEYS.DEVICE_ID);

        // Signing in retires the guest row this install made while signed
        // out; signing out keeps the owned row, which is the real device.
        if (stored !== null && previous === null && userId !== null) {
          try {
            await deviceService.removeDevice(stored);
          } catch (error) {
            logger.warn('Could not retire the guest device row');
          }
        }
      } else if (stored !== null) {
        setDeviceId(stored);
      }

      await register();
    };

    settle().catch(error => logger.error('Device registration failed', error));
  }, [register, isPushReady, isAuthReady, userId]);

  // A ref so a new push token does not restart the heartbeat interval.
  const registerRef = useRef(register);
  useEffect(() => {
    registerRef.current = register;
  }, [register]);

  useEffect(() => {
    if (deviceId === null) {
      return;
    }

    const beat = async (): Promise<void> => {
      const wifiMac = await deviceService.getWifiMacAddress();
      if (wifiMac === null) {
        setNeedsLocationPermission(true);
        return;
      }
      // A heartbeat from an unregistered BSSID would mark the device UNKNOWN.
      if (registeredMac.current !== wifiMac) {
        logger.info('Not registered on this WiFi; registering');
        await registerRef.current();
        return;
      }
      try {
        await deviceService.sendHeartbeat(deviceId, {
          battery_level: await deviceService.getBatteryLevel(),
          wifi_mac: wifiMac,
        });
      } catch (error) {
        logger.debug('Heartbeat failed');
      }
    };

    const runBeat = (): void => {
      beat().catch(() => undefined);
    };

    runBeat();
    heartbeatTimer.current = setInterval(runBeat, HEARTBEAT_INTERVAL_MS);

    return () => {
      if (heartbeatTimer.current !== null) {
        clearInterval(heartbeatTimer.current);
      }
    };
  }, [deviceId]);

  return {deviceId, needsLocationPermission};
}
