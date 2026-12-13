/** App-wide errors from the last failed request; cleared after ERROR_AUTO_CLOSE_MS. */

import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import type {ApiError} from '@/types/api';
import {ERROR_PREFIX, isAuthError} from '@/types/api';
import {ERROR_AUTO_CLOSE_MS} from '@utils/constants';
import {onUnexpectedError, UNEXPECTED_ERRORS} from '@utils/globalErrors';

export interface ErrorContextValue {
  errors: ApiError[];
  showErrors: (errors: ApiError[]) => void;
  clearErrors: () => void;
  fieldErrors: Record<string, string>;
}

export const ErrorContext = createContext<ErrorContextValue | undefined>(
  undefined,
);

interface ErrorProviderProps {
  children: ReactNode;
}

export function ErrorProvider({
  children,
}: ErrorProviderProps): React.JSX.Element {
  const [errors, setErrors] = useState<ApiError[]>([]);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearErrors = useCallback((): void => {
    setErrors([]);
  }, []);

  // Session-ending errors are dropped (D4): the api-client has already signed
  // the user out, or the session they belonged to is gone (a superseded
  // refresh), so a banner would only flash over the next screen. AUTH_001,
  // AUTH_004 and an AUTH_003 on a field say something about the request and
  // stay. Mirrors `toVisibleErrors` in `web/src/utils/api-client.ts`. Nothing
  // left to show leaves the current banner as it is.
  const showErrors = useCallback((next: ApiError[]): void => {
    const visible = next.filter(error => !isAuthError(error));
    if (visible.length > 0 || next.length === 0) {
      setErrors(visible);
    }
  }, []);

  // An error nothing caught gets the generic banner, not a tap that did
  // nothing (PLAY-022). A fatal one is the ErrorBoundary's.
  useEffect(
    () =>
      onUnexpectedError(isFatal => {
        if (isFatal) {
          return false;
        }
        setErrors([...UNEXPECTED_ERRORS]);
        return true;
      }),
    [],
  );

  useEffect(() => {
    if (errors.length === 0) {
      return;
    }
    dismissTimer.current = setTimeout(clearErrors, ERROR_AUTO_CLOSE_MS);
    return (): void => {
      if (dismissTimer.current !== null) {
        clearTimeout(dismissTimer.current);
      }
    };
  }, [clearErrors, errors]);

  const fieldErrors = useMemo((): Record<string, string> => {
    // Only VAL_* errors map to a field; the rest belong in the banner.
    return errors.reduce<Record<string, string>>((accumulator, error) => {
      if (error.code.startsWith(ERROR_PREFIX.VALIDATION) && error.field) {
        accumulator[error.field] = error.message;
      }
      return accumulator;
    }, {});
  }, [errors]);

  const value = useMemo(
    (): ErrorContextValue => ({errors, showErrors, clearErrors, fieldErrors}),
    [clearErrors, errors, fieldErrors, showErrors],
  );

  return (
    <ErrorContext.Provider value={value}>{children}</ErrorContext.Provider>
  );
}
