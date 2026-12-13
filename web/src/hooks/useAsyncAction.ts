/**
 * The one "run a call, track busy, report the failure, say whether it worked"
 * (QUAL-019). Every write on the dashboard goes through it rather than its own
 * setBusy/try/catch/finally. QUAL-019 asks the mobile app for the same hook;
 * keep the two in step.
 */

import {useCallback, useEffect, useRef, useState} from 'react';

export interface AsyncAction {
  /** True while a call started by `run` is in flight. */
  busy: boolean;
  /**
   * Runs `call`. Resolves true once it succeeded, false once it failed; the
   * failure goes to `onError` unless the caller has unmounted by then. Never
   * rejects, so a press handler may fire and forget it.
   */
  run: (call: () => Promise<unknown>) => Promise<boolean>;
}

/** @param onError - Receives every failure; usually `useApiErrors().capture`. */
export function useAsyncAction(onError: (error: unknown) => void): AsyncAction {
  const [busy, setBusy] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // A call that settles after its screen closed must not set state on it.
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(async (call: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await call();
      return true;
    } catch (error) {
      // `onError` usually sets state on the closed screen too.
      if (mounted.current) {
        onErrorRef.current(error);
      }
      return false;
    } finally {
      if (mounted.current) {
        setBusy(false);
      }
    }
  }, []);

  return {busy, run};
}
