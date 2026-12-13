/** Sending alerts, and the outcome of the last send. */

import {useContext} from 'react';

import {DeviceContext} from '@context/DeviceContext';
import type {AlertDeliveryStatus, AlertOutcome} from '@/types/device';

export interface UseAlertsResult {
  isSending: boolean;
  /** Per-device outcome of the most recent send. */
  lastDelivery: AlertDeliveryStatus[];
  /**
   * An empty array targets every device on the network. Errors go to the
   * error context, not a rejected promise.
   */
  sendAlert: (deviceIds: string[]) => Promise<AlertOutcome>;
}

export function useAlerts(): UseAlertsResult {
  const context = useContext(DeviceContext);
  if (context === undefined) {
    throw new Error('useAlerts must be used inside a DeviceProvider');
  }
  return context;
}
