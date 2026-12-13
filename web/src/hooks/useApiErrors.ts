/**
 * Error state for a screen or form, per the contract shared with mobile:
 * session-ending errors (AUTH_002/AUTH_003) end the session in the
 * interceptor, `VAL_*` errors go under the field they name, and everything
 * else is a banner that closes itself after `BANNER_AUTO_DISMISS_MS`. The
 * timer is the `ErrorBanner`'s own; wire its `onDismiss` to `dismissBanner`,
 * which drops the banner's entries and leaves the field errors standing until
 * the next submit calls `clear`. Every
 * entry is rendered, not just the first, and none is dropped: a `VAL_*` error
 * naming a field this screen does not draw goes to the banner too (FE-010).
 */

import {useCallback, useMemo, useState} from 'react';

import type {ApiError} from '@/types/api';
import {isValidationError} from '@/types/api';
import {toDisplayErrors, toVisibleErrors} from '@/utils/api-client';

interface ApiErrorOptions {
  /**
   * Show session-ending errors instead of dropping them. Only screens with no
   * session to end set this (sign-in, password reset, account deletion).
   */
  showAuthErrors?: boolean;
  /**
   * The request fields this screen draws an input for. A `VAL_*` error on one
   * of them goes under that input; on any other field, to the banner.
   */
  fields?: readonly string[];
}

interface ApiErrorState {
  banner: ApiError[];
  /** Field name to message, for `VAL_*` errors on a field listed in the options. */
  fields: Record<string, string>;
  capture: (error: unknown) => void;
  /** Drops every error, banner and field alike: call it when a new submit starts. */
  clear: () => void;
  /** Drops the banner's errors only; the field errors stay. The banner's `onDismiss`. */
  dismissBanner: () => void;
}

const NO_FIELDS: readonly string[] = [];

/** A `VAL_*` error on a field the screen draws: shown under that field. */
function isFieldError(error: ApiError, drawn: readonly string[]): boolean {
  return isValidationError(error) && error.field !== undefined && drawn.includes(error.field);
}

/** Splits errors into the banner and per-field messages. Exported for tests. */
export function partitionErrors(
  errors: readonly ApiError[],
  drawn: readonly string[],
): {banner: ApiError[]; fields: Record<string, string>} {
  const banner: ApiError[] = [];
  const fields: Record<string, string> = {};
  for (const error of errors) {
    if (isFieldError(error, drawn) && error.field !== undefined) {
      fields[error.field] = error.message;
    } else {
      banner.push(error);
    }
  }
  return {banner, fields};
}

/**
 * The error in anything thrown that names `field`, whatever its code. For a
 * page whose state hangs on one field, such as a refused reset link.
 */
export function findFieldError(thrown: unknown, field: string): ApiError | undefined {
  return toDisplayErrors(thrown).find(item => item.field === field);
}

export function useApiErrors(options: ApiErrorOptions = {}): ApiErrorState {
  const {showAuthErrors = false, fields: drawn = NO_FIELDS} = options;
  const [errors, setErrors] = useState<ApiError[]>([]);
  // Callers pass a fresh array literal each render; compare by content.
  const drawnKey = drawn.join('\n');
  const drawnFields = useMemo(
    () => (drawnKey === '' ? NO_FIELDS : drawnKey.split('\n')),
    [drawnKey],
  );

  const clear = useCallback(() => {
    setErrors([]);
  }, []);

  const dismissBanner = useCallback(() => {
    setErrors(current => current.filter(item => isFieldError(item, drawnFields)));
  }, [drawnFields]);

  const capture = useCallback(
    (error: unknown) => {
      setErrors(showAuthErrors ? toDisplayErrors(error) : toVisibleErrors(error));
    },
    [showAuthErrors],
  );

  const {banner, fields} = useMemo(
    () => partitionErrors(errors, drawnFields),
    [errors, drawnFields],
  );

  return {banner, fields, capture, clear, dismissBanner};
}
