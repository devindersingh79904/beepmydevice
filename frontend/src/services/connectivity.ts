/**
 * Whether this phone has a connection, from @react-native-community/netinfo
 * (FEAT-016). The one place the library is imported.
 *
 * Two answers, for two uses. `isConnected` is whether there is a network at
 * all: only its absence pauses heartbeats. `isOnline` adds reachability and
 * drives the offline banner. Reachability is a probe of the API, and a probe
 * can miss (a timeout on a slow link), so a heartbeat is never skipped on it:
 * one skipped on a guess lets the server mark the device OFFLINE.
 */

import NetInfo, {
  type NetInfoConfiguration,
  type NetInfoState,
} from '@react-native-community/netinfo';
import Config from 'react-native-config';

import {
  API_ROUTES,
  REACHABILITY_CHECK_INTERVAL_MS,
  REACHABILITY_RETRY_INTERVAL_MS,
  REACHABILITY_TIMEOUT_MS,
} from '@utils/constants';

export interface Connectivity {
  /** A network interface is up (or nothing says it is not). */
  isConnected: boolean;
  /** Connected, and the API is not known to be unreachable: no banner. */
  isOnline: boolean;
}

/**
 * Where and how NetInfo checks reachability. Its default polls
 * clients3.google.com from app start, before consent; the API's own
 * unauthenticated /health, with HEAD, tells the same thing and contacts nobody
 * else. Any 2xx counts: it means the server the app depends on answered.
 *
 * Both platforms probe: `useNativeReachability: false` turns off Android's
 * VALIDATED capability check, which can stay false on a network that reaches
 * the API perfectly well (a captive-portal check blocked, a private DNS) and
 * would pin the "No connection" strip while every request succeeds. The probe
 * answers the question the strip asks -- can the app reach its API.
 */
export function reachabilityConfiguration(
  apiBaseUrl: string = Config.API_BASE_URL ?? '',
): Partial<NetInfoConfiguration> {
  return {
    reachabilityUrl: `${apiBaseUrl}${API_ROUTES.HEALTH}`,
    reachabilityMethod: 'HEAD',
    reachabilityTest: async response => response.ok,
    reachabilityLongTimeout: REACHABILITY_CHECK_INTERVAL_MS,
    reachabilityShortTimeout: REACHABILITY_RETRY_INTERVAL_MS,
    reachabilityRequestTimeout: REACHABILITY_TIMEOUT_MS,
    useNativeReachability: false,
  };
}

let isConfigured = false;

/** Before NetInfo's first state is built, or it starts the default probe. */
function configureOnce(): void {
  if (isConfigured) {
    return;
  }
  NetInfo.configure(reachabilityConfiguration());
  isConfigured = true;
}

/** Only an explicit false counts: null means "not checked yet". */
export function isConnected(state: NetInfoState): boolean {
  return state.isConnected !== false;
}

/**
 * Online unless the platform says otherwise. `isInternetReachable` is null
 * until checked, and a phone on a captive or slow network must not be called
 * offline on a guess, so only an explicit false counts.
 */
export function isOnline(state: NetInfoState): boolean {
  return isConnected(state) && state.isInternetReachable !== false;
}

/** Calls back with every change, starting with the current state. */
export function onConnectivityChange(
  listener: (connectivity: Connectivity) => void,
): () => void {
  configureOnce();
  return NetInfo.addEventListener(state =>
    listener({isConnected: isConnected(state), isOnline: isOnline(state)}),
  );
}
