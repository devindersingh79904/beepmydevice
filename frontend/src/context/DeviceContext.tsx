/**
 * Owns the shared device list: every page of it, each device once, kept live
 * by the status WebSocket and refetched when the app returns to the foreground.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import type {
  AlertDeliveryStatus,
  Device,
  DeviceStatusUpdate,
} from '@/types/device';
import {useAppActive} from '@hooks/useAppActive';
import {isApiErrorArray} from '@services/api';
import * as alertService from '@services/alert';
import * as deviceService from '@services/device';
import * as websocketService from '@services/websocket';
import {FIRST_PAGE, MAX_PAGE_SIZE} from '@utils/constants';
import {applyStatusUpdate, uniqueDevices} from '@utils/helpers';
import {getLogger} from '@utils/logger';
import {coalesce} from '@utils/serial';

import {AuthContext} from './AuthContext';
import {ErrorContext} from './ErrorContext';

const logger = getLogger('device-context');

export interface DeviceContextValue {
  devices: Device[];
  networkName: string | null;
  isLoading: boolean;
  isRefreshing: boolean;
  refresh: () => Promise<void>;
  removeDevice: (deviceId: string) => Promise<void>;
  isSending: boolean;
  lastDelivery: AlertDeliveryStatus[];
  sendAlert: (deviceIds: string[]) => Promise<boolean>;
}

export const DeviceContext = createContext<DeviceContextValue | undefined>(
  undefined,
);

interface DeviceProviderProps {
  children: ReactNode;
}

/**
 * Every page, in the API's largest page size, merged by device_id (FE-003,
 * FE-004): the dashboard and the Settings counts both need the whole list.
 */
async function fetchEveryPage(): Promise<Device[]> {
  const items: Device[] = [];
  let page = FIRST_PAGE;
  let hasNext = true;
  while (hasNext) {
    const result = await deviceService.listDevices({
      page,
      limit: MAX_PAGE_SIZE,
    });
    items.push(...result.items);
    hasNext =
      result.pagination.has_next && page < result.pagination.total_pages;
    page += 1;
  }
  return uniqueDevices(items);
}

export function DeviceProvider({
  children,
}: DeviceProviderProps): React.JSX.Element {
  const auth = useContext(AuthContext);
  const errorContext = useContext(ErrorContext);

  const [devices, setDevices] = useState<Device[]>([]);
  const [networkName, setNetworkName] = useState<string | null>(null);
  const [isLoading, setLoading] = useState(false);
  const [isRefreshing, setRefreshing] = useState(false);
  const [isSending, setSending] = useState(false);
  const [lastDelivery, setLastDelivery] = useState<AlertDeliveryStatus[]>([]);
  // Read by the frame handler between renders; always set with the state.
  const devicesRef = useRef<Device[]>([]);
  // Bumped on sign-out, so a list fetched for the old session is dropped.
  const session = useRef(0);

  const isAuthenticated = auth?.isAuthenticated ?? false;

  const show = useCallback((next: Device[]): void => {
    devicesRef.current = next;
    setDevices(next);
  }, []);

  const report = useCallback(
    (error: unknown): void => {
      if (isApiErrorArray(error)) {
        errorContext?.showErrors(error);
        return;
      }
      throw error;
    },
    [errorContext],
  );

  const fetchDevices = useCallback(async (): Promise<void> => {
    const startedIn = session.current;
    try {
      // Read on every load, not once per sign-in: on a first sign-in the list
      // loads before location is granted, and the header stayed on "Finding
      // network…" (FE-019). The grant returns the app to the foreground,
      // which reloads.
      const [items, name] = await Promise.all([
        fetchEveryPage(),
        deviceService.getWifiNetworkName(),
      ]);
      if (session.current === startedIn) {
        show(items);
        setNetworkName(name);
      }
    } catch (error) {
      report(error);
    }
  }, [report, show]);

  // Overlapping requests (a frame, a pull, a return to the app) share one rerun.
  const reload = useMemo(() => coalesce(fetchDevices), [fetchDevices]);

  const refresh = useCallback(async (): Promise<void> => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  useEffect(() => {
    if (!isAuthenticated) {
      session.current += 1;
      show([]);
      return;
    }
    const loadFirst = async (): Promise<void> => {
      setLoading(true);
      await reload();
      setLoading(false);
    };
    loadFirst().catch(error => {
      logger.error('Could not load devices', error);
      setLoading(false);
    });
  }, [isAuthenticated, reload, show]);

  // The list went stale while the app was in the background (FE-005).
  const reloadIfSignedIn = useCallback((): void => {
    if (isAuthenticated) {
      reload().catch(error => logger.error('Could not refresh devices', error));
    }
  }, [isAuthenticated, reload]);
  useAppActive(reloadIfSignedIn);
  // A ref, so a new error context does not reopen the socket.
  const reloadRef = useRef(reloadIfSignedIn);
  useEffect(() => {
    reloadRef.current = reloadIfSignedIn;
  }, [reloadIfSignedIn]);

  useEffect(() => {
    const token = auth?.token ?? null;
    if (!isAuthenticated || token === null) {
      return;
    }

    websocketService.connect(token);
    const unsubscribe = websocketService.onStatusUpdate(
      (update: DeviceStatusUpdate) => {
        const patched = applyStatusUpdate(devicesRef.current, update);
        if (patched === null) {
          reloadRef.current();
          return;
        }
        show(patched);
      },
    );

    return (): void => {
      unsubscribe();
      websocketService.disconnect();
    };
  }, [auth?.token, isAuthenticated, show]);

  const removeDevice = useCallback(
    async (deviceId: string): Promise<void> => {
      try {
        await deviceService.removeDevice(deviceId);
        show(
          devicesRef.current.filter(device => device.device_id !== deviceId),
        );
      } catch (error) {
        report(error);
      }
    },
    [report, show],
  );

  const sendAlert = useCallback(
    async (deviceIds: string[]): Promise<boolean> => {
      setSending(true);
      try {
        const result = await alertService.sendAlert({device_ids: deviceIds});
        setLastDelivery(result.delivery_status);

        // A 200 can still mean every push failed; success is any device reached.
        const delivered = result.delivery_status.some(
          item => item.status !== 'FAILED',
        );
        logger.info(
          `Alert ${result.alert_id} to ${deviceIds.length} device(s): ` +
            `${delivered ? 'delivered' : 'no device reached'}`,
        );
        return delivered;
      } catch (error) {
        report(error);
        return false;
      } finally {
        setSending(false);
      }
    },
    [report],
  );

  const value = useMemo(
    (): DeviceContextValue => ({
      devices,
      networkName,
      isLoading,
      isRefreshing,
      refresh,
      removeDevice,
      isSending,
      lastDelivery,
      sendAlert,
    }),
    [
      devices,
      isLoading,
      isRefreshing,
      isSending,
      lastDelivery,
      networkName,
      refresh,
      removeDevice,
      sendAlert,
    ],
  );

  return (
    <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>
  );
}
