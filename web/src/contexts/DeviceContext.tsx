/** The device list: fetched once, shared by every screen, and patched by WebSocket frames. */

import {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import type {ReactElement, ReactNode} from 'react';

import {useAuth} from '@/contexts/AuthContext';
import {useStatusSocket} from '@/hooks/useStatusSocket';
import * as deviceService from '@/services/device.service';
import type {ApiError} from '@/types/api';
import type {Device, DeviceStatusFrame} from '@/types/models';
import {MAX_PAGE_SIZE} from '@/utils/constants';
import {toDisplayErrors} from '@/utils/api-client';
import {getLogger} from '@/utils/logger';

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

  const refresh = useCallback(async () => {
    setLoading(true);
    setErrors([]);
    try {
      // A home network fits in one page.
      const page = await deviceService.listDevices(1, MAX_PAGE_SIZE);
      logger.debug('Device list loaded', {
        count: page.items.length,
        total: page.pagination?.total_count ?? page.items.length,
      });
      setDevices(page.items);
    } catch (error) {
      // AUTH_* already ended the session in the interceptor.
      const displayed = toDisplayErrors(error);
      setErrors(displayed.filter(item => !item.code.startsWith('AUTH_')));
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (session === null) {
      setDevices([]);
      setLoaded(false);
      return;
    }
    void refresh();
  }, [session, refresh]);

  /**
   * Apply one status frame in place, touching only the fields it carries.
   * Frames for unknown devices are ignored; they arrive on the next refresh.
   */
  const applyFrame = useCallback((frame: DeviceStatusFrame) => {
    logger.debug('Status frame', {
      device: frame.device_id,
      status: frame.status ?? 'unchanged',
      battery: frame.battery ?? 'unchanged',
    });
    setDevices(current =>
      current.map(device =>
        device.device_id === frame.device_id
          ? {
              ...device,
              // A null field on the frame means "unchanged".
              status: frame.status ?? device.status,
              battery_level: frame.battery ?? device.battery_level,
              // A frame is proof of a heartbeat.
              last_heartbeat: frame.timestamp,
            }
          : device,
      ),
    );
  }, []);

  const {live} = useStatusSocket(session !== null, applyFrame);

  const remove = useCallback(async (deviceId: string) => {
    await deviceService.removeDevice(deviceId);
    logger.info('Device removed', {device: deviceId});
    setDevices(current => current.filter(device => device.device_id !== deviceId));
  }, []);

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
