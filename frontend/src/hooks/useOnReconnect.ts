/** Runs a callback when the phone comes back online (FEAT-016). */

import {useEffect, useRef} from 'react';

import {useIsOnline} from '@context/ConnectivityContext';

export function useOnReconnect(onReconnect: () => void): void {
  const isOnline = useIsOnline();
  const wasOnline = useRef(isOnline);
  const callback = useRef(onReconnect);
  useEffect(() => {
    callback.current = onReconnect;
  }, [onReconnect]);

  useEffect(() => {
    if (isOnline && !wasOnline.current) {
      callback.current();
    }
    wasOnline.current = isOnline;
  }, [isOnline]);
}
