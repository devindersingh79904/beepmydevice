/**
 * Load-on-mount state for one request (QUAL-019): the value, whether a first
 * load has finished, and a reload. A load that answers after a newer one
 * started, or after unmount, is dropped.
 */

import {useCallback, useEffect, useRef, useState} from 'react';
import type {Dispatch, SetStateAction} from 'react';

export interface Resource<T> {
  data: T;
  /** Replace the local copy, e.g. with what a write echoed back. */
  setData: Dispatch<SetStateAction<T>>;
  /** True once a first load has finished, successfully or not. */
  loaded: boolean;
  /** Loads again; never rejects (failures go to `onError`). */
  reload: () => Promise<void>;
}

/**
 * @param load - Must be stable (a `useCallback`); a new one reloads.
 * @param initial - Shown until the first answer, and kept on failure.
 * @param onError - Receives every failure; must be stable too.
 * @param enabled - False skips loading, e.g. while signed out.
 */
export function useResource<T>(
  load: () => Promise<T>,
  initial: T,
  onError: (error: unknown) => void,
  enabled: boolean = true,
): Resource<T> {
  const [data, setData] = useState<T>(initial);
  const [loaded, setLoaded] = useState(false);
  const generation = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    generation.current += 1;
    const mine = generation.current;
    try {
      const value = await load();
      if (generation.current === mine) {
        setData(value);
      }
    } catch (error) {
      if (generation.current === mine) {
        onError(error);
      }
    } finally {
      if (generation.current === mine) {
        setLoaded(true);
      }
    }
  }, [load, onError]);

  useEffect(() => {
    if (enabled) {
      void reload();
    }
    return () => {
      // Drops whatever is in flight once this load is superseded or unmounted.
      generation.current += 1;
    };
  }, [enabled, reload]);

  return {data, setData, loaded, reload};
}
