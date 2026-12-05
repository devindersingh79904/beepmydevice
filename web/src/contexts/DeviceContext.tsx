/**
 * The device list: every page of it, each device once, shared by every screen,
 * patched by status frames and refetched on any other frame, on (re)connect and
 * when the tab comes back into view (FE-004, FE-005).
 */

import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState} from 'react';
import type {ReactElement, ReactNode} from 'react';

import {useAuth} from '@/contexts/AuthContext';
import {useOnReturn} from '@/hooks/useOnReturn';
import {useStatusSocket} from '@/hooks/useStatusSocket';
import * as deviceService from '@/services/device.service';
import type {ApiError} from '@/types/api';
import type {Device, DeviceStatusFrame} from '@/types/models';
import {toDisplayErrors} from '@/utils/api-client';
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
  refresh: () => Promise<void>;
  remove: (deviceId: string) => Promise<void>;
}

const DeviceContext = createContext<DeviceContextValue | null>(null);

export function DeviceProvider({children}: {children: ReactNode}): ReactElement {
  const {session} = useAuth();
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
    try {
      const items = await deviceService.listAllDevices();
      if (generation.current !== startedIn) {
        return;
      }
      logger.debug('Device list loaded', {count: items.length});
      show(items);
      setErrors([]);
    } catch (error) {
      // AUTH_* already ended the session in the interceptor.
      const displayed = toDisplayErrors(error);
      setErrors(displayed.filter(item => !item.code.startsWith('AUTH_')));
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, [show]);

  // Overlapping requests (frames, focus, a button) share one rerun.
  const refresh = useMemo(() => coalesce(fetchDevices), [fetchDevices]);

  useEffect(() => {
    if (session === null) {
      generation.current += 1;
      show([]);
      setLoaded(false);
      return;
    }
    void refresh();
  }, [session, refresh, show]);

  useOnReturn(() => {
    if (session !== null) {
      void refresh();
    }
  });

  /** Apply a status frame in place; anything else (or an unknown device) refetches. */
  const applyFrame = useCallback(
    (frame: DeviceStatusFrame) => {
      logger.debug('Status frame', {type: frame.type, device: frame.device_id ?? 'none'});
      const patched = deviceService.applyStatusFrame(devicesRef.current, frame);
      if (patched === null) {
        void refresh();
        return;
      }
      show(patched);
    },
    [refresh, show],
  );

  const {live} = useStatusSocket(session !== null, applyFrame);

  const remove = useCallback(async (deviceId: string) => {
    await deviceService.removeDevice(deviceId);
    logger.info('Device removed', {device: deviceId});
    show(devicesRef.current.filter(device => device.device_id !== deviceId));
  }, [show]);

  const value = useMemo<DeviceContextValue>(
    () => ({devices, loading, loaded, errors, live, refresh, remove}),
    [devices, loading, loaded, errors, live, refresh, remove],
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
