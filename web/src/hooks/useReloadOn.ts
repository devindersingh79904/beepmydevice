/** Re-runs a reload whenever a key changes after mount, such as the device context's `revision`. */

import {useEffect, useRef} from 'react';

/**
 * Not on mount: whatever owns `reload` loads itself then. Each change of `key`
 * reloads once, whatever value it changes to.
 */
export function useReloadOn(key: number, reload: () => Promise<void>): void {
  const seen = useRef(key);
  useEffect(() => {
    if (key !== seen.current) {
      seen.current = key;
      void reload();
    }
  }, [key, reload]);
}
