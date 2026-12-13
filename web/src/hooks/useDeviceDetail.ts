/**
 * One device and its alert history, for the device details (FEAT-013).
 *
 * The device is fetched by ID (GET /devices/{id}), so an UNKNOWN one, which
 * the list never holds, still opens; while it is listed, the list's copy wins,
 * since status frames keep that one current. Every structural frame refetches
 * it: a device removed, or a caller removed from its network (BE-027), answers
 * DEVICE_001 or AUTH_004, and the details then say it is gone rather than
 * offering actions the server would refuse.
 */

import {useCallback, useMemo, useState} from 'react';

import {useDevices} from '@/contexts/DeviceContext';
import {useReloadOn} from '@/hooks/useReloadOn';
import {useResource} from '@/hooks/useResource';
import * as alertService from '@/services/alert.service';
import * as deviceService from '@/services/device.service';
import type {ApiError, Paged} from '@/types/api';
import type {AlertLog, Device} from '@/types/models';
import {toVisibleErrors} from '@/utils/api-client';
import {DEVICE_GONE_CODES, DEVICE_HISTORY_PAGE_SIZE, FIRST_PAGE} from '@/utils/constants';

export interface DeviceDetailState {
  /** Null until the first answer, and once gone. */
  device: Device | null;
  /** The server no longer lets the caller see this device. */
  gone: boolean;
  history: Paged<AlertLog>;
  historyLoaded: boolean;
  page: number;
  setPage: (page: number) => void;
  /** Reloads the history, e.g. after an alert was sent from the details. */
  reloadHistory: () => Promise<void>;
  /** Failures other than "gone", for the banner. */
  errors: ApiError[];
}

const NO_HISTORY: Paged<AlertLog> = {items: [], pagination: null};

function isGone(errors: readonly ApiError[]): boolean {
  return errors.some(error => DEVICE_GONE_CODES.includes(error.code));
}

export function useDeviceDetail(deviceId: string): DeviceDetailState {
  const {devices, revision} = useDevices();
  const [errors, setErrors] = useState<ApiError[]>([]);
  const [gone, setGone] = useState(false);
  const [page, setPage] = useState(FIRST_PAGE);

  const onError = useCallback((error: unknown) => {
    const visible = toVisibleErrors(error);
    if (isGone(visible)) {
      setGone(true);
    } else {
      setErrors(visible);
    }
  }, []);

  const loadDevice = useCallback(async (): Promise<Device | null> => {
    setErrors([]);
    const device = await deviceService.getDevice(deviceId);
    setGone(false);
    return device;
  }, [deviceId]);
  const fetched = useResource(loadDevice, null, onError);

  const loadHistory = useCallback(
    () => alertService.listAlertsForDevice(deviceId, page, DEVICE_HISTORY_PAGE_SIZE),
    [deviceId, page],
  );
  const history = useResource(loadHistory, NO_HISTORY, onError);

  useReloadOn(revision, fetched.reload);

  const listed = useMemo(
    () => devices.find(device => device.device_id === deviceId) ?? null,
    [devices, deviceId],
  );

  return {
    device: gone ? null : (listed ?? fetched.data),
    gone,
    history: history.data,
    historyLoaded: history.loaded,
    page,
    setPage,
    reloadHistory: history.reload,
    errors,
  };
}
