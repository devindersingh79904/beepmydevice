/** Device API calls and local device introspection. */

import {Linking, PermissionsAndroid, Platform} from 'react-native';
import DeviceInfo from 'react-native-device-info';
import {NetworkInfo} from 'react-native-network-info';

import type {PaginationMeta, PaginationParams} from '@/types/api';
import type {
  Device,
  DeviceRegisterRequest,
  DeviceRegisterResponse,
  DeviceType,
  DiscoveredDevice,
  HeartbeatRequest,
  ScanSubmission,
  ScanSubmissionResponse,
} from '@/types/device';
import type {Observation} from './discovery';
import {API_ROUTES, PLACEHOLDER_MACS, STORAGE_KEYS} from '@utils/constants';
import {saveDeviceToken} from '@utils/credentials';
import {normalizeMacAddress} from '@utils/helpers';
import {getLogger} from '@utils/logger';
import {setItem} from '@utils/storage';

import {get, getPaginated, post, put, remove} from './api';
import {recordMinimumVersion} from './appVersion';

const logger = getLogger('device-service');

/** DeviceInfo reports battery as 0-1; the API and UI both use 0-100. */
const BATTERY_SCALE = 100;
/** DeviceInfo returns -1 when the platform has no battery to report. */
const NO_BATTERY = -1;
/** What Android reports as the SSID when it will not reveal it. */
const UNKNOWN_SSID = '<unknown ssid>';

/** Resolves with the whole result, so a join screen can name the network. */
export async function registerDevice(
  payload: DeviceRegisterRequest,
): Promise<DeviceRegisterResponse> {
  const result = await post<DeviceRegisterRequest, DeviceRegisterResponse>(
    API_ROUTES.DEVICE_REGISTER,
    payload,
  );

  await setItem(STORAGE_KEYS.DEVICE_ID, result.device_id);
  if (result.device_token !== null) {
    // A guest's only credential; it authorises just this device's heartbeat.
    // Its own key: a guest response that lands after a sign-in must never
    // replace the session token (FE-002).
    await saveDeviceToken(result.device_token);
  }
  recordMinimumVersion(result.min_app_version);
  logger.info(`Registered as ${result.is_guest ? 'guest' : 'owned'} device`);
  return result;
}

export async function listDevices(
  params?: PaginationParams,
): Promise<{items: Device[]; pagination: PaginationMeta}> {
  return getPaginated<Device>(API_ROUTES.DEVICE_LIST, params);
}

export async function getDevice(deviceId: string): Promise<Device> {
  return get<Device>(API_ROUTES.DEVICE_DETAIL(deviceId));
}

export async function sendHeartbeat(
  deviceId: string,
  payload: HeartbeatRequest,
): Promise<void> {
  await put<HeartbeatRequest, Device>(
    API_ROUTES.DEVICE_HEARTBEAT(deviceId),
    payload,
  );
}

export async function removeDevice(deviceId: string): Promise<void> {
  await remove(API_ROUTES.DEVICE_DETAIL(deviceId));
}

export function detectDeviceType(): DeviceType {
  switch (Platform.OS) {
    case 'ios':
      return 'ios';
    case 'android':
      return 'android';
    case 'windows':
      return 'windows';
    case 'macos':
      return 'macos';
    default:
      // Not iOS: that would route pushes to the wrong provider.
      throw new Error(`Unsupported platform: ${Platform.OS}`);
  }
}

/**
 * What location access allows. `approximate` reads no BSSID: Android hides it
 * unless precise location is granted. `blocked` only the settings can change.
 */
export type LocationPermission =
  'granted' | 'approximate' | 'denied' | 'blocked';

const {ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION} =
  PermissionsAndroid.PERMISSIONS;

/** Never asks, so it is safe on every heartbeat. */
export async function getLocationPermission(): Promise<LocationPermission> {
  if (Platform.OS !== 'android') {
    // iOS grants this through the Info.plist prompt raised by NetworkInfo.
    return 'granted';
  }
  if (await PermissionsAndroid.check(ACCESS_FINE_LOCATION)) {
    return 'granted';
  }
  return (await PermissionsAndroid.check(ACCESS_COARSE_LOCATION))
    ? 'approximate'
    : 'denied';
}

/**
 * Shows the system dialog. Only from a user action (the disclosure, a
 * notice), never from a background path: repeated prompts turn into a
 * permanent "don't ask again".
 */
export async function requestLocationPermission(): Promise<LocationPermission> {
  if (Platform.OS !== 'android') {
    return 'granted';
  }
  // COARSE alongside FINE, or Android 12+ ignores the request.
  const results = await PermissionsAndroid.requestMultiple([
    ACCESS_FINE_LOCATION,
    ACCESS_COARSE_LOCATION,
  ]);
  const {GRANTED, NEVER_ASK_AGAIN} = PermissionsAndroid.RESULTS;
  if (results[ACCESS_FINE_LOCATION] === GRANTED) {
    return 'granted';
  }
  if (results[ACCESS_COARSE_LOCATION] === GRANTED) {
    return 'approximate';
  }
  return results[ACCESS_FINE_LOCATION] === NEVER_ASK_AGAIN
    ? 'blocked'
    : 'denied';
}

/** This app's page in the system settings, where a blocked permission lives. */
export async function openAppSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch (error) {
    logger.warn('Could not open the app settings', {error});
  }
}

/**
 * The WiFi BSSID, or null when unreadable. A placeholder BSSID is null too, or
 * every phone reporting it would share one network.
 */
export async function getWifiMacAddress(): Promise<string | null> {
  if ((await getLocationPermission()) !== 'granted') {
    logger.warn('Location permission denied; cannot read the WiFi BSSID');
    return null;
  }

  try {
    const bssid = await NetworkInfo.getBSSID();
    if (bssid === null || bssid === undefined || bssid === '') {
      return null;
    }
    const normalized = normalizeMacAddress(bssid);
    return PLACEHOLDER_MACS.includes(normalized) ? null : normalized;
  } catch (error) {
    logger.error('Could not read the WiFi BSSID', error);
    return null;
  }
}

/** The SSID. Never an authorisation on its own. */
export async function getWifiNetworkName(): Promise<string | null> {
  if ((await getLocationPermission()) !== 'granted') {
    return null;
  }
  try {
    const ssid = await NetworkInfo.getSSID();
    return ssid === null ||
      ssid === undefined ||
      ssid === '' ||
      ssid === UNKNOWN_SSID
      ? null
      : ssid;
  } catch (error) {
    logger.error('Could not read the WiFi SSID', error);
    return null;
  }
}

export async function getBatteryLevel(): Promise<number | null> {
  try {
    const level = await DeviceInfo.getBatteryLevel();
    if (level === NO_BATTERY) {
      return null;
    }
    return Math.round(level * BATTERY_SCALE);
  } catch (error) {
    logger.error('Could not read the battery level', error);
    return null;
  }
}

/** Refused unless the caller administers the network named. */
export async function submitScan(
  wifiMac: string,
  devices: Observation[],
): Promise<number> {
  const result = await post<ScanSubmission, ScanSubmissionResponse>(
    API_ROUTES.DEVICE_SCAN,
    {wifi_mac: wifiMac, devices},
  );
  return result.recorded;
}

export async function listDiscovered(): Promise<DiscoveredDevice[]> {
  return get<DiscoveredDevice[]>(API_ROUTES.DEVICE_DISCOVERED);
}

/** It returns if a later scan sees it again. */
export async function ignoreDiscovered(discoveredId: string): Promise<void> {
  await remove(API_ROUTES.DEVICE_DISCOVERED_DETAIL(discoveredId));
}
