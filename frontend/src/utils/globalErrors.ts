/**
 * The last line for errors nothing else caught (PLAY-022, FEAT-020).
 *
 * There is no crash-reporting SDK: the decision for FEAT-020 is Play Vitals
 * only, so an unexpected JS error is logged (WARNING and above reach logcat in
 * release, PLAY-025) and turned into something the user can act on instead of
 * a dead tap or a killed app:
 *
 * - a non-fatal error (and, in release, an unhandled promise rejection) shows
 *   the generic banner through ErrorProvider;
 * - a fatal error shows the ErrorBoundary fallback, with Restart.
 *
 * In a development build the previous handler (the red box, LogBox) still runs
 * as well, for errors and unhandled rejections alike, so a developer sees both
 * LogBox and what a user would see. A fatal error with nothing on screen to
 * show it -- a headless push task -- falls through to it too, as it did before.
 *
 * Consequence of Vitals-only, accepted with FEAT-020: in release a fatal JS
 * error is contained by the ErrorBoundary and the previous handler is not
 * called, so the process does not crash and Play Vitals never records it. JS
 * fatals are contained and visible only in logcat; choosing Crashlytics (or
 * another reporter) instead is the owner's decision in PENDING.md.
 */

import type {ApiError} from '@/types/api';
import {ERROR_BOUNDARY_STRINGS} from '@/constants/strings';
import {getLogger} from '@utils/logger';

const logger = getLogger('global-errors');

/** The API's own "something failed on our side" code, reused for local faults. */
export const SYSTEM_ERROR_CODE = 'SYS_001';

/** What the banner shows for a failure that carries no ApiError[] of its own. */
export const UNEXPECTED_ERRORS: readonly ApiError[] = [
  {code: SYSTEM_ERROR_CODE, message: ERROR_BOUNDARY_STRINGS.UNEXPECTED},
];

/** Returns whether it showed the user something for this error. */
type UnexpectedErrorListener = (isFatal: boolean) => boolean;

const listeners = new Set<UnexpectedErrorListener>();

/** ErrorProvider (non-fatal) and ErrorBoundary (fatal) listen here. */
export function onUnexpectedError(
  listener: UnexpectedErrorListener,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Logs the error and tells the screens; false when nothing was shown. */
export function reportUnexpectedError(
  error: unknown,
  isFatal: boolean,
): boolean {
  logger.error(isFatal ? 'Fatal JS error' : 'Unhandled JS error', error);
  let isShown = false;
  listeners.forEach(listener => {
    isShown = listener(isFatal) || isShown;
  });
  return isShown;
}

type ErrorHandler = (error: unknown, isFatal?: boolean) => void;

interface PromiseRejectionTracker {
  enablePromiseRejectionTracker?: (options: {
    allRejections: boolean;
    onUnhandled: (id: number, error: unknown) => void;
    onHandled: (id: number) => void;
  }) => void;
}

/**
 * The LogBox line for an unhandled rejection, worded as React Native's own
 * tracker words it (promiseRejectionTrackingOptions.js), so the message of
 * the rejection is on the entry itself rather than only in `cause`.
 */
export function unhandledRejectionMessage(id: number, error: unknown): string {
  const message = error instanceof Error ? error.toString() : String(error);
  return `Uncaught (in promise, id: ${id})${message ? `: "${message}"` : ''}`;
}

/**
 * React Native tracks unhandled rejections only in development (LogBox); in
 * release Hermes drops them silently, which is how a failed tap did nothing.
 * Hermes holds one tracker, so in development this one replaces React
 * Native's and hands the rejection on to `previous` (LogBox) itself.
 */
function trackRejections(previous: ErrorHandler): void {
  const hermes = (globalThis as {HermesInternal?: PromiseRejectionTracker})
    .HermesInternal;
  hermes?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (id, error) => {
      reportUnexpectedError(error, false);
      if (__DEV__) {
        previous(
          new Error(unhandledRejectionMessage(id, error), {cause: error}),
          false,
        );
      }
    },
    // A rejection handled after being reported; React Native warns the same.
    onHandled: id => {
      if (__DEV__) {
        logger.warn(`Promise rejection handled (id: ${id})`);
      }
    },
  });
}

/** Called once, from index.js, before the app registers. */
export function installGlobalErrorHandler(): void {
  if (typeof ErrorUtils === 'undefined') {
    return;
  }
  const previous: ErrorHandler = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error: unknown, isFatal?: boolean): void => {
    const fatal = isFatal === true;
    const wasShown = reportUnexpectedError(error, fatal);
    if (__DEV__ || (fatal && !wasShown)) {
      previous(error, isFatal);
    }
  });
  trackRejections(previous);
}
