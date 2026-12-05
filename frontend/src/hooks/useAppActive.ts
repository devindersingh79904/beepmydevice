/** Runs a callback whenever the app returns to the foreground. */

import {useEffect, useRef} from 'react';
import {AppState} from 'react-native';

/**
 * A permission changed in the system settings is noticed only here: Android
 * sends the app no event, it just resumes it.
 */
export function useAppActive(onActive: () => void): void {
  const callback = useRef(onActive);
  useEffect(() => {
    callback.current = onActive;
  }, [onActive]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        callback.current();
      }
    });
    return (): void => subscription.remove();
  }, []);
}
