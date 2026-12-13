/** Registers this device and keeps its heartbeat going. */

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import DeviceInfo from 'react-native-device-info';

import {TERMS_VERSION} from '@/constants/legal';
import {useIsConnected} from '@context/ConnectivityContext';
import {useAppActive} from '@hooks/useAppActive';
import {useOnReconnect} from '@hooks/useOnReconnect';
import {isApiErrorArray} from '@services/api';
import * as deviceService from '@services/device';
import {INVITE_ERROR_CODES} from '@/types/api';
import type {DeviceRegisterRequest} from '@/types/device';
import {HEARTBEAT_INTERVAL_MS, STORAGE_KEYS} from '@utils/constants';
import {getLogger} from '@utils/logger';
import {coalesce, createMutex, type Mutex} from '@utils/serial';
import {getItem, removeItem} from '@utils/storage';

const logger = getLogger('use-device-registration');

/** Distinct from both a user ID and null, which means signed out. */
const UNSET_USER = Symbol('unset-user');

/**
 * What came of entering an invite code or claiming this WiFi. Failures from
 * the API are thrown as ApiError[].
 */
export type JoinResult =
  | {kind: 'joined'; networkName: string | null; isHome: boolean}
  | {kind: 'no-wifi'};

/** Why the WiFi BSSID could not be read; each has its own way out. */
export type LocationIssue = 'denied' | 'blocked' | 'approximate' | 'no-wifi';

export interface UseDeviceRegistrationResult {
  deviceId: string | null;
  /** Set when the WiFi BSSID could not be read; the UI must say why. */
  locationIssue: LocationIssue | null;
  /** Asks again, or opens the settings where only they can help, then retries. */
  fixLocation: () => Promise<void>;
  /** True when the server refused a guest without an invite (INVITE_002). */
  needsInvite: boolean;
  /** Register this phone with an admin's invite code. */
  joinWithCode: (code: string) => Promise<JoinResult>;
  /** "Use this WiFi as my network": move this phone to a network of its own here. */
  claimThisWifi: () => Promise<JoinResult>;
  /** Forget this phone's row and register afresh, e.g. after leaving a network. */
  reregister: () => Promise<void>;
  /**
   * From the last registration: true when this account administers the
   * network the phone is on, so Scan is offered (FE-014). Null until known,
   * or when the API does not say.
   */
  isNetworkAdmin: boolean | null;
}

/** Extra fields for a registration that moves the phone on purpose. */
type MoveRequest = Pick<DeviceRegisterRequest, 'invite_code' | 'new_network'>;

function isInviteRequired(error: unknown): boolean {
  return (
    isApiErrorArray(error) &&
    error.some(item => item.code === INVITE_ERROR_CODES.REQUIRED)
  );
}

async function buildPayload(
  wifiMac: string,
  pushToken: string | null,
): Promise<DeviceRegisterRequest> {
  return {
    device_name: await DeviceInfo.getDeviceName(),
    device_type: deviceService.detectDeviceType(),
    device_os_version: DeviceInfo.getSystemVersion(),
    // Survives a reinstall, which the push token does not.
    install_id: await DeviceInfo.getUniqueId(),
    push_token: pushToken ?? '',
    wifi_mac: wifiMac,
    network_name: (await deviceService.getWifiNetworkName()) ?? undefined,
    // Recorded for a guest; an account holds its own acceptance.
    terms_version: TERMS_VERSION,
  };
}

async function diagnoseLocation(wasBlocked: boolean): Promise<LocationIssue> {
  const permission = await deviceService.getLocationPermission();
  if (permission === 'granted') {
    return 'no-wifi';
  }
  // A check cannot tell "don't ask again" from "not asked"; a request can.
  return permission === 'denied' && wasBlocked ? 'blocked' : permission;
}

/**
 * @param isPushReady - Wait for this, or the phone registers without and then
 *   with a token, and appears twice.
 * @param isAuthReady - False while the session is restored and `userId` is
 *   null even for a signed-in user.
 * @param canCollect - Consent (terms and the location disclosure) is given.
 *   Until then nothing about this phone or its WiFi leaves it (PLAY-005).
 */
export function useDeviceRegistration(
  pushToken: string | null,
  isPushReady: boolean,
  userId: string | null,
  isAuthReady: boolean,
  canCollect: boolean,
): UseDeviceRegistrationResult {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [locationIssue, setLocationIssue] = useState<LocationIssue | null>(
    null,
  );
  const [needsInvite, setNeedsInvite] = useState(false);
  const [isNetworkAdmin, setNetworkAdmin] = useState<boolean | null>(null);
  const heartbeatTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const isLocationBlocked = useRef(false);
  // A beat can outlast the interval; a second one must not pile up behind it.
  const isBeating = useRef(false);
  // True while a registration request is out; a beat then has nothing to add.
  const isRegistering = useRef(false);
  // Every registration request runs alone, in call order (FE-002): one that
  // overlaps another is queued, never dropped.
  const [lock] = useState(createMutex);
  const mutex = useCallback<Mutex>(
    task =>
      lock(async () => {
        isRegistering.current = true;
        try {
          return await task();
        } finally {
          isRegistering.current = false;
        }
      }),
    [lock],
  );
  const previousUserId = useRef<string | null | typeof UNSET_USER>(UNSET_USER);
  const registeredMac = useRef<string | null>(null);
  // Read when a queued registration starts, not when it was asked for, so a
  // run queued before a token rotation still sends the new token (FE-002).
  const latestPushToken = useRef(pushToken);
  latestPushToken.current = pushToken;

  /** The BSSID, or null after recording why it cannot be read. */
  const readWifiMac = useCallback(async (): Promise<string | null> => {
    const wifiMac = await deviceService.getWifiMacAddress();
    setLocationIssue(
      wifiMac === null
        ? await diagnoseLocation(isLocationBlocked.current)
        : null,
    );
    return wifiMac;
  }, []);

  const registerOnce = useCallback(async (): Promise<void> => {
    try {
      const wifiMac = await readWifiMac();
      if (wifiMac === null) {
        return;
      }

      const result = await deviceService.registerDevice(
        await buildPayload(wifiMac, latestPushToken.current),
      );
      setDeviceId(result.device_id);
      setNetworkAdmin(result.is_network_admin ?? null);
      setNeedsInvite(false);
      registeredMac.current = wifiMac;
    } catch (error) {
      if (isInviteRequired(error)) {
        // Expected for a new guest: joining takes the admin's code.
        // Also what a removed guest hears: its row is gone, so stop beating for it.
        logger.info('Joining a network needs an invite code');
        setNeedsInvite(true);
        setDeviceId(null);
        setNetworkAdmin(null);
        registeredMac.current = null;
        await removeItem(STORAGE_KEYS.DEVICE_ID);
      } else {
        logger.error('Could not register this device', error);
      }
    }
  }, [readWifiMac]);

  /**
   * Calls while one is in flight (a sign-in during the launch registration, a
   * push token rotated mid-request) share one rerun after it, with the latest
   * token and account.
   */
  const register = useMemo(
    () => coalesce(registerOnce, mutex),
    [registerOnce, mutex],
  );

  /** Register with a request to move this phone, and report where it now is. */
  const registerMoving = useCallback(
    (move: MoveRequest): Promise<JoinResult> =>
      mutex(async (): Promise<JoinResult> => {
        const wifiMac = await readWifiMac();
        if (wifiMac === null) {
          return {kind: 'no-wifi'};
        }
        const result = await deviceService.registerDevice({
          ...(await buildPayload(wifiMac, latestPushToken.current)),
          ...move,
        });
        setDeviceId(result.device_id);
        setNetworkAdmin(result.is_network_admin ?? null);
        setNeedsInvite(false);
        registeredMac.current = wifiMac;
        return {
          kind: 'joined',
          networkName: result.network_name,
          isHome: result.status !== 'UNKNOWN',
        };
      }),
    [mutex, readWifiMac],
  );

  const joinWithCode = useCallback(
    (code: string): Promise<JoinResult> =>
      registerMoving({invite_code: code.trim()}),
    [registerMoving],
  );

  const claimThisWifi = useCallback(
    (): Promise<JoinResult> => registerMoving({new_network: true}),
    [registerMoving],
  );

  const reregister = useCallback(async (): Promise<void> => {
    setDeviceId(null);
    // The old row's admin flag says nothing about the network it joins next.
    setNetworkAdmin(null);
    registeredMac.current = null;
    await removeItem(STORAGE_KEYS.DEVICE_ID);
    await register();
  }, [register]);

  useEffect(() => {
    if (!isPushReady || !isAuthReady || !canCollect) {
      return;
    }

    // Nothing is deleted from here: the server keys a phone's row on its
    // install id, which outlives every sign-out. Signing in turns a guest row
    // into this account's; signing out leaves the owned row in place (FE-001).
    const settle = async (): Promise<void> => {
      const stored = await getItem<string>(STORAGE_KEYS.DEVICE_ID);
      const previous = previousUserId.current;
      const isFirstRun = previous === UNSET_USER;
      const hasChanged = !isFirstRun && previous !== userId;
      previousUserId.current = userId;

      if (hasChanged) {
        setDeviceId(null);
        setNetworkAdmin(null);
        registeredMac.current = null;
        await removeItem(STORAGE_KEYS.DEVICE_ID);
      } else if (stored !== null) {
        setDeviceId(stored);
      }

      // Signed out, a phone joins only through Join network with an invite
      // code; it never registers as a bare guest. A guest it already is keeps
      // its row through its device token.
      if (userId === null && (hasChanged || stored === null)) {
        return;
      }
      await register();
    };

    settle().catch(error => logger.error('Device registration failed', error));
    // pushToken: a rotated token is registered at once.
  }, [register, isPushReady, isAuthReady, userId, canCollect, pushToken]);

  // A ref so a new push token does not restart the heartbeat interval.
  const registerRef = useRef(register);
  useEffect(() => {
    registerRef.current = register;
  }, [register]);

  // A permission granted in the settings counts as soon as the app returns.
  const retryIfStuck = useCallback((): void => {
    if (canCollect && locationIssue !== null) {
      registerRef
        .current()
        .catch(error => logger.error('Could not register on return', error));
    }
  }, [canCollect, locationIssue]);
  useAppActive(retryIfStuck);

  // Back online, the phone registers again so a token rotated or a WiFi
  // changed meanwhile reaches the server (FEAT-016).
  const reRegisterIfKnown = useCallback((): void => {
    if (canCollect && deviceId !== null) {
      registerRef
        .current()
        .catch(error => logger.error('Could not register on reconnect', error));
    }
  }, [canCollect, deviceId]);
  useOnReconnect(reRegisterIfKnown);

  // With no network a beat can only fail, so it is skipped. Only that: an
  // unreachable verdict is a guess (Android's VALIDATED can fail while the
  // API answers), and a skipped beat lets the server mark the device OFFLINE.
  const isConnected = useIsConnected();
  // Assigned during render, deliberately: the interval below reads the
  // latest value without being torn down and restarted on every change.
  // Idempotent, so a render React discards leaves nothing wrong behind.
  const isConnectedRef = useRef(isConnected);
  isConnectedRef.current = isConnected;

  const fixLocation = useCallback(async (): Promise<void> => {
    if (locationIssue === 'blocked') {
      await deviceService.openAppSettings();
      return;
    }
    if (locationIssue === 'denied' || locationIssue === 'approximate') {
      const permission = await deviceService.requestLocationPermission();
      isLocationBlocked.current = permission === 'blocked';
    }
    await registerRef.current();
  }, [locationIssue]);

  useEffect(() => {
    if (deviceId === null || !canCollect) {
      return;
    }

    const beat = async (): Promise<void> => {
      if (!isConnectedRef.current) {
        return;
      }
      const wifiMac = await readWifiMac();
      // The registration under way reads the WiFi itself and settles the MAC.
      if (wifiMac === null || isRegistering.current) {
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
      } catch {
        logger.debug('Heartbeat failed');
      }
    };

    const runBeat = (): void => {
      if (isBeating.current) {
        return;
      }
      isBeating.current = true;
      beat()
        .catch(error => logger.error('Heartbeat failed unexpectedly', error))
        .finally(() => {
          isBeating.current = false;
        });
    };

    runBeat();
    heartbeatTimer.current = setInterval(runBeat, HEARTBEAT_INTERVAL_MS);

    return (): void => {
      if (heartbeatTimer.current !== null) {
        clearInterval(heartbeatTimer.current);
      }
    };
  }, [deviceId, canCollect, readWifiMac]);

  return {
    deviceId,
    locationIssue,
    fixLocation,
    needsInvite,
    joinWithCode,
    claimThisWifi,
    reregister,
    isNetworkAdmin,
  };
}
