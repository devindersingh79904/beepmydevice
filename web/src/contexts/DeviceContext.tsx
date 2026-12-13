/**
 * The device list: every page of it, each device once, shared by every screen,
 * patched by status frames and refetched on any other frame, on (re)connect and
 * when the tab comes back into view (FE-004, FE-005).
 *
 * A `device_removed` frame also drops the device it names at once, before the
 * refetch answers (BE-027): a member the admin removed sees the admin's devices
 * leave without a refocus. Every structural frame bumps `revision`, which the
 * network record and the Settings membership lists reload on, so being removed
 * from a network shows everywhere, not only in the device list.
 *
 * A status frame never bumps it, even one the list cannot patch in place (an
 * UNKNOWN status, a device not listed yet): an off-network phone heartbeats
 * every 30 seconds, and each of those would otherwise reload every
 * membership-derived view in every open tab. Such a frame refetches the device
 * list only.
 *
 * State belongs to one signed-in user: the gate keys this provider on the
 * session's `user_id`, so a switch of account remounts it with nothing of the
 * previous user's left in it.
 */

import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from 'react';
import type {ReactElement, ReactNode} from 'react';

import {useAuth} from '@/contexts/AuthContext';
import {useOnReturn} from '@/hooks/useOnReturn';
import {useStatusSocket} from '@/hooks/useStatusSocket';
import * as deviceService from '@/services/device.service';
import type {ApiError} from '@/types/api';
import type {Device, DeviceStatusFrame} from '@/types/models';
import {toVisibleErrors} from '@/utils/api-client';
import {WS_EVENTS} from '@/utils/constants';
import {applyStatusFrame, withoutRemoved} from '@/utils/devices';
import {getLogger} from '@/utils/logger';
import {coalesce} from '@/utils/serial';

const logger = getLogger('device-context');

interface DeviceContextValue {
  devices: Device[];
  loading: boolean;
  /** True once a first load has finished, successfully or not. */
  loaded: boolean;
  errors: ApiError[];
  /** True while the status socket is connected. */
  live: boolean;
  /**
   * True once the server closed the socket because this session opened one
   * elsewhere (BE-030): live updates are paused here until `reconnect`.
   */
  superseded: boolean;
  /** Reopens a superseded status socket, once. */
  reconnect: () => void;
  /**
   * Bumped by every frame that is not a plain status update (a registration, a
   * removal, a member removed or leaving, a subscription): data derived from
   * membership should reload when it changes.
   */
  revision: number;
  refresh: () => Promise<void>;
  remove: (deviceId: string) => Promise<void>;
}

const DeviceContext = createContext<DeviceContextValue | null>(null);

interface DeviceList {
  devices: Device[];
  loading: boolean;
  loaded: boolean;
  errors: ApiError[];
  /** The list as of the last `show`, for handlers that run between renders. */
  current: () => Device[];
  show: (next: Device[]) => void;
  refresh: () => Promise<void>;
}

/** The fetched list and its load state, emptied on sign-out. */
function useDeviceList(signedIn: boolean): DeviceList {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<ApiError[]>([]);
  // Read by the frame handler between renders; always set with the state.
  const devicesRef = useRef<Device[]>([]);
  // Bumped on sign-out, so a list fetched for the old session is dropped.
  const generation = useRef(0);

  const show = useCallback((next: Device[]) => {
    devicesRef.current = next;
    setDevices(next);
  }, []);

  const fetchDevices = useCallback(async () => {
    const startedIn = generation.current;
    setLoading(true);
    // Emptied first, so the same failure again is a new banner, not one still closed.
    setErrors([]);
    try {
      const items = await deviceService.listAllDevices();
      if (generation.current === startedIn) {
        logger.debug('Device list loaded', {count: items.length});
        show(items);
      }
    } catch (error) {
      setErrors(toVisibleErrors(error));
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, [show]);

  // Overlapping requests (frames, focus, a button) share one rerun.
  const refresh = useMemo(() => coalesce(fetchDevices), [fetchDevices]);

  useEffect(() => {
    if (!signedIn) {
      generation.current += 1;
      show([]);
      setLoaded(false);
      return;
    }
    void refresh();
  }, [signedIn, refresh, show]);

  const current = useCallback(() => devicesRef.current, []);

  return {devices, loading, loaded, errors, current, show, refresh};
}

export function DeviceProvider({children}: {children: ReactNode}): ReactElement {
  const {session} = useAuth();
  const signedIn = session !== null;
  const {devices, loading, loaded, errors, current, show, refresh} = useDeviceList(signedIn);
  const [revision, setRevision] = useState(0);

  useOnReturn(() => {
    if (signedIn) {
      void refresh();
    }
  });

  /**
   * Apply a status frame in place; anything else (or an unknown device) refetches.
   * Only a structural frame bumps `revision`.
   */
  const applyFrame = useCallback(
    (frame: DeviceStatusFrame) => {
      logger.debug('Status frame', {type: frame.type, device: frame.device_id ?? 'none'});
      const patched = applyStatusFrame(current(), frame);
      if (patched !== null) {
        show(patched);
        return;
      }
      show(withoutRemoved(current(), frame));
      if (frame.type !== WS_EVENTS.DEVICE_STATUS) {
        setRevision(value => value + 1);
      }
      void refresh();
    },
    [current, refresh, show],
  );

  const {live, superseded, reconnect} = useStatusSocket(signedIn, applyFrame);

  const remove = useCallback(
    async (deviceId: string) => {
      await deviceService.removeDevice(deviceId);
      logger.info('Device removed', {device: deviceId});
      show(current().filter(device => device.device_id !== deviceId));
    },
    [current, show],
  );

  const value = useMemo<DeviceContextValue>(
    () => ({devices, loading, loaded, errors, live, superseded, reconnect, revision, refresh, remove}),
    [devices, loading, loaded, errors, live, superseded, reconnect, revision, refresh, remove],
  );

  return <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>;
}

/** The shared device list. Throws outside the provider. */
export function useDevices(): DeviceContextValue {
  const context = useContext(DeviceContext);
  if (context === null) {
    throw new Error('useDevices must be used inside <DeviceProvider>');
  }
  return context;
}
