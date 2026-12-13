/** Alert history for one device. */

import {useCallback, useEffect, useState} from 'react';

import * as alertService from '@services/alert';
import type {AlertLog} from '@/types/device';
import {getLogger} from '@utils/logger';

import {useAsyncAction} from './useAsyncAction';

const logger = getLogger('use-device-alert-history');

/** Supporting detail: a failure shows an empty list, not a banner. */
function logOnly(error: unknown): void {
  logger.error('Could not load alert history', error);
}

export interface UseDeviceAlertHistoryResult {
  alerts: AlertLog[];
  isLoading: boolean;
  refresh: () => Promise<void>;
}

/**
 * @param deviceId - Device to read history for, or null to hold off loading.
 */
export function useDeviceAlertHistory(
  deviceId: string | null,
): UseDeviceAlertHistoryResult {
  const [alerts, setAlerts] = useState<AlertLog[]>([]);
  const {run, isBusy} = useAsyncAction(logOnly);

  const refresh = useCallback(async (): Promise<void> => {
    if (deviceId === null) {
      return;
    }
    await run(async () => {
      const {items} = await alertService.getDeviceAlertLogs(deviceId);
      setAlerts(items);
    });
  }, [deviceId, run]);

  useEffect(() => {
    refresh().catch(error =>
      logger.error('Could not load alert history', error),
    );
  }, [refresh]);

  return {alerts, isLoading: isBusy, refresh};
}
