/** Runs a callback whenever the dashboard comes back into view (FE-005). */

import {useEffect, useRef} from 'react';

/**
 * A tab in the background misses nothing the socket sends, but a laptop that
 * slept, or a socket that was down, does: the list is refetched on return.
 */
export function useOnReturn(onReturn: () => void): void {
  const callback = useRef(onReturn);
  callback.current = onReturn;

  useEffect(() => {
    const handleFocus = (): void => callback.current();
    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        callback.current();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);
}
