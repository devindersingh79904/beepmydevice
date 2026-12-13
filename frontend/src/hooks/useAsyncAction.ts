/**
 * The one "run a call, track busy, report the error, say whether it worked"
 * helper (QUAL-019). Before it, that try/catch/finally was written out in
 * every hook and context that calls the API.
 *
 * `report` decides what a failure means: `useReportApiErrors` sends an
 * `ApiError[]` to the banner and rethrows anything else, so a bug is not
 * swallowed as a failed request. `run` resolves `false` only for a reported
 * failure; it rejects if `report` rethrows.
 */

import {useCallback, useEffect, useRef, useState} from 'react';

export type ReportError = (error: unknown) => void;

export interface AsyncAction {
  /** Runs `call`; true if it settled, false if it failed and was reported. */
  run: (call: () => Promise<unknown>) => Promise<boolean>;
  /** True while at least one `run` is in flight. */
  isBusy: boolean;
}

export function useAsyncAction(report: ReportError): AsyncAction {
  const [inFlight, setInFlight] = useState(0);
  // A call that settles after unmount must not set state.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return (): void => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async (call: () => Promise<unknown>): Promise<boolean> => {
      setInFlight(count => count + 1);
      try {
        await call();
        return true;
      } catch (error) {
        report(error);
        return false;
      } finally {
        if (mounted.current) {
          setInFlight(count => count - 1);
        }
      }
    },
    [report],
  );

  return {run, isBusy: inFlight > 0};
}
