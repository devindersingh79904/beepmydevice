/**
 * Finds what else is on this WiFi. Runs on the phone: the cloud backend cannot
 * see the home network. mDNS finds only what advertises; the sweep finds only
 * what answers on port 80. Neither sees phones or laptops.
 */

import {NativeModules} from 'react-native';
import {NetworkInfo} from 'react-native-network-info';

import {
  MDNS_PER_TYPE_MS,
  MDNS_SERVICE_TYPES,
  SWEEP_CONCURRENCY,
  SWEEP_LAST_HOST,
  SWEEP_PORT,
  SWEEP_TIMEOUT_MS,
} from '@utils/constants';
import {getLogger} from '@utils/logger';

const logger = getLogger('discovery-service');

const IPV4_OCTETS = 4;

/** `LanProbeModule.kt`: a TCP connect, which Android's cleartext policy does not govern. */
interface LanProbe {
  reachable: (ip: string, port: number, timeoutMs: number) => Promise<boolean>;
}

/** Mirrors DiscoverySource on the server. */
export type DiscoverySource = 'MDNS' | 'SWEEP';

export interface Observation {
  ip_address: string;
  device_name: string | null;
  device_type: string | null;
  discovered_via: DiscoverySource;
}

/** Name fragments that identify a kind of device, most specific first. */
const TYPE_HINTS: readonly (readonly [string, readonly string[]])[] = [
  ['printer', ['printer', 'print', 'officejet', 'deskjet', 'laserjet', 'ipp']],
  ['tv', ['tv', 'bravia', 'aquos', 'firestick', 'shield']],
  ['speaker', ['sonos', 'echo', 'homepod', 'speaker', 'soundbar', 'raop']],
  ['chromecast', ['chromecast', 'googlecast', 'nest', 'roku']],
  ['router', ['router', 'gateway', 'fritz', 'archer', 'netgear', 'unifi']],
  ['macos', ['macbook', 'imac', 'mac-mini']],
  ['ios', ['iphone', 'ipad']],
  ['android', ['android', 'pixel', 'galaxy']],
  ['windows', ['desktop', 'workstation', 'windows']],
];

/** A display hint from the advertised name; nothing branches on it. */
export function identifyType(name: string | null): string | null {
  if (name === null) {
    return null;
  }
  const lowered = name.toLowerCase();
  for (const [type, fragments] of TYPE_HINTS) {
    if (fragments.some(fragment => lowered.includes(fragment))) {
      return type;
    }
  }
  return null;
}

/** E.g. "192.168.1". Always a /24: a real /16 would mean 65,534 probes. */
export async function getSubnetPrefix(): Promise<string | null> {
  const address = await NetworkInfo.getIPV4Address();
  if (address === null || address === undefined) {
    return null;
  }
  const octets = address.split('.');
  if (octets.length !== IPV4_OCTETS) {
    return null;
  }
  return octets.slice(0, IPV4_OCTETS - 1).join('.');
}

/**
 * Whether anything accepts a connection on {@link SWEEP_PORT}. On Android a
 * socket (FE-017): release builds allow no cleartext http at all, so an
 * http:// probe would fail on every address. Elsewhere (iOS, the web review
 * build) there is no such module, and an http request stands in.
 */
async function probe(ip: string): Promise<boolean> {
  const native = NativeModules.LanProbe as LanProbe | undefined;
  if (native === undefined) {
    return httpProbe(ip);
  }
  try {
    return await native.reachable(ip, SWEEP_PORT, SWEEP_TIMEOUT_MS);
  } catch {
    // Refused as not a private address; not worth logging 254 times.
    return false;
  }
}

/**
 * Any reply counts, even 4xx. fetch ignores a `timeout` option, so the
 * AbortController is what stops a probe hanging on the OS TCP timeout.
 */
async function httpProbe(ip: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SWEEP_TIMEOUT_MS);
  try {
    // Port 80 is http's default: SWEEP_PORT.
    await fetch(`http://${ip}/`, {
      method: 'HEAD',
      signal: controller.signal,
    });
    return true;
  } catch {
    // Aborted, refused or unreachable; not worth logging 254 times.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Runs tasks with at most `width` in flight. */
async function pooled<T>(
  tasks: readonly (() => Promise<T>)[],
  width: number,
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= tasks.length) {
        return;
      }
      results[index] = await tasks[index]();
    }
  };

  await Promise.all(
    Array.from({length: Math.min(width, tasks.length)}, () => worker()),
  );
  return results;
}

/** Addresses on the local /24 that answer on port 80; names stay null. */
export async function sweepSubnet(): Promise<Observation[]> {
  const prefix = await getSubnetPrefix();
  if (prefix === null) {
    logger.warn('No IPv4 address; cannot sweep the subnet');
    return [];
  }

  const hosts = Array.from({length: SWEEP_LAST_HOST}, (_, index) => index + 1);
  const answered = await pooled(
    hosts.map(host => async (): Promise<string | null> => {
      const ip = `${prefix}.${host}`;
      return (await probe(ip)) ? ip : null;
    }),
    SWEEP_CONCURRENCY,
  );

  return answered
    .filter((ip): ip is string => ip !== null)
    .map(ip => ({
      ip_address: ip,
      device_name: null,
      device_type: null,
      discovered_via: 'SWEEP' as const,
    }));
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** The part of react-native-zeroconf this scan uses. */
interface ZeroconfScanner {
  on: (event: string, handler: (payload: unknown) => void) => void;
  scan: (type: string, protocol: string, domain: string) => void;
  stop: () => void;
  removeDeviceListeners: () => void;
}

function toObservation(service: unknown): Observation | null {
  if (typeof service !== 'object' || service === null) {
    return null;
  }
  const {addresses, name} = service as {addresses?: unknown; name?: unknown};
  const ip = Array.isArray(addresses)
    ? // IPv4 only, or a device would be counted once per address family.
      addresses.find(
        (address): address is string =>
          typeof address === 'string' && address.includes('.'),
      )
    : undefined;
  if (ip === undefined) {
    return null;
  }
  const deviceName = typeof name === 'string' ? name : null;
  return {
    ip_address: ip,
    device_name: deviceName,
    device_type: identifyType(deviceName),
    discovered_via: 'MDNS',
  };
}

/**
 * Browses one service type, then stops it. The native module holds a single
 * browse and a single multicast lock: each scan() stops the one before and
 * releases its lock, so asking for every type at once left only the last one
 * listening, with "MulticastLock under-locked" errors (R-006). One type at a
 * time, each stopped before the next, keeps the lock balanced.
 */
async function browseType(
  zeroconf: ZeroconfScanner,
  type: string,
): Promise<void> {
  try {
    zeroconf.scan(type, 'tcp', 'local.');
  } catch {
    logger.warn(`Could not scan for _${type}._tcp`);
    return;
  }
  await wait(MDNS_PER_TYPE_MS);
  try {
    zeroconf.stop();
  } catch {
    // Already stopped; the next type starts clean either way.
  }
}

/** Degrades to an empty list if Zeroconf is unavailable, so the sweep still runs. */
export async function scanMdns(): Promise<Observation[]> {
  let Zeroconf: new () => ZeroconfScanner;
  try {
    // Lazy: a static import would throw at load where the native module is missing.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    Zeroconf = require('react-native-zeroconf').default;
  } catch {
    logger.warn('Zeroconf is unavailable; scanning by sweep only');
    return [];
  }

  const zeroconf = new Zeroconf();
  const found = new Map<string, Observation>();
  zeroconf.on('resolved', service => {
    const observation = toObservation(service);
    if (observation !== null) {
      found.set(observation.ip_address, observation);
    }
  });
  zeroconf.on('error', error => {
    logger.warn('mDNS reported an error; keeping what was found', {
      error: String(error),
    });
  });

  // mDNS has no "done"; each type ends when its window does.
  for (const type of MDNS_SERVICE_TYPES) {
    await browseType(zeroconf, type);
  }
  try {
    zeroconf.removeDeviceListeners();
  } catch {
    // Already torn down; nothing to do.
  }
  return [...found.values()];
}

/** A scan's findings, or none (logged) when it failed. */
function fulfilledOrEmpty(
  result: PromiseSettledResult<Observation[]>,
  scan: string,
): Observation[] {
  if (result.status === 'fulfilled') {
    return result.value;
  }
  logger.warn(`${scan} failed; merging what the other scan found`, {
    error: String(result.reason),
  });
  return [];
}

/**
 * Both scans merged, one entry per address; mDNS wins since it has names.
 * Throws when both scans failed: that is not "nothing found", and must not be
 * submitted as an empty scan.
 */
export async function scanNetwork(): Promise<Observation[]> {
  // Together: one after the other took the whole mDNS window (every type in
  // turn) plus the sweep. The sweep is capped at SWEEP_CONCURRENCY probes, a
  // trickle beside a WiFi link, and each mDNS type gets a window several
  // times longer than a responder needs, so neither crowds the other out.
  // Settled, not all: one side failing must not discard what the other found.
  const [mdns, sweep] = await Promise.allSettled([scanMdns(), sweepSubnet()]);
  if (mdns.status === 'rejected' && sweep.status === 'rejected') {
    logger.warn('Subnet sweep failed as well as mDNS', {
      error: String(sweep.reason),
    });
    throw mdns.reason;
  }
  const named = fulfilledOrEmpty(mdns, 'mDNS');
  const swept = fulfilledOrEmpty(sweep, 'Subnet sweep');

  const merged = new Map<string, Observation>();
  for (const observation of swept) {
    merged.set(observation.ip_address, observation);
  }
  for (const observation of named) {
    merged.set(observation.ip_address, observation);
  }

  logger.info(
    `Discovered ${merged.size} device(s): ${named.length} named, ${swept.length} by sweep`,
  );
  return [...merged.values()];
}
