import {useEffect, useState} from 'react';

import type {DeviceStatusUpdate} from '@/types/device';
import * as websocketService from '@services/websocket';

export interface UseWebSocketResult {
  isConnected: boolean;
  lastUpdate: DeviceStatusUpdate | null;
}

/** Observes the socket DeviceProvider owns; never opens a second one. */
export function useWebSocket(enabled: boolean): UseWebSocketResult {
  const [isConnected, setConnected] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<DeviceStatusUpdate | null>(null);

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    // The provider may have opened the socket before this subscribed.
    setConnected(websocketService.isConnected());
    const unsubscribeStatus = websocketService.onStatusUpdate(setLastUpdate);
    const unsubscribeConnection =
      websocketService.onConnectionChange(setConnected);

    return (): void => {
      unsubscribeStatus();
      unsubscribeConnection();
    };
  }, [enabled]);

  return {isConnected, lastUpdate};
}
