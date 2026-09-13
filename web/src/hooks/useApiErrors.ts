/**
 * Error state for a screen or form, per the contract shared with mobile:
 * `AUTH_*` ends the session (handled in the interceptor), field errors go
 * under their input, everything else is a self-closing banner. Every entry is
 * rendered, not just the first.
 */

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import type {ApiError} from '@/types/api';
import {isValidationError} from '@/types/api';
import {toDisplayErrors} from '@/utils/api-client';
import {BANNER_AUTO_DISMISS_MS} from '@/utils/constants';

interface ApiErrorOptions {
  /** Show `AUTH_*` errors instead of dropping them. Only the sign-in screen sets this. */
  showAuthErrors?: boolean;
}

interface ApiErrorState {
  banner: ApiError[];
  /** Field name to message. */
  fields: Record<string, string>;
  capture: (error: unknown) => void;
  clear: () => void;
}

export function useApiErrors(options: ApiErrorOptions = {}): ApiErrorState {
  const {showAuthErrors = false} = options;
  const [errors, setErrors] = useState<ApiError[]>([]);
  const timerRef = useRef<number>();

  const clear = useCallback(() => {
    window.clearTimeout(timerRef.current);
    setErrors([]);
  }, []);

  const capture = useCallback(
    (error: unknown) => {
      const captured = toDisplayErrors(error);
      setErrors(
        showAuthErrors
          ? captured
          : // The user is already on their way to sign-in.
            captured.filter(item => !item.code.startsWith('AUTH_')),
      );
    },
    [showAuthErrors],
  );

  const {banner, fields} = useMemo(() => {
    const bannerErrors: ApiError[] = [];
    const fieldErrors: Record<string, string> = {};

    for (const error of errors) {
      // Any error naming a field goes under it, VAL_* or not.
      if (error.field !== undefined && error.field !== '') {
        fieldErrors[error.field] = error.message;
      } else if (!isValidationError(error)) {
        bannerErrors.push(error);
      } else {
        // A VAL_* with no field still has to be shown somewhere.
        bannerErrors.push(error);
      }
    }

    return {banner: bannerErrors, fields: fieldErrors};
  }, [errors]);

  // Only the banner auto-closes; field errors stay until the value changes.
  useEffect(() => {
    window.clearTimeout(timerRef.current);
    if (banner.length === 0) {
      return;
    }
    timerRef.current = window.setTimeout(() => {
      setErrors(current => current.filter(item => item.field !== undefined && item.field !== ''));
    }, BANNER_AUTO_DISMISS_MS);

    return () => window.clearTimeout(timerRef.current);
  }, [banner]);

  return {banner, fields, capture, clear};
}
