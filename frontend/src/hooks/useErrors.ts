import {useCallback, useContext} from 'react';

import {ErrorContext} from '@context/ErrorContext';
import {isApiErrorArray} from '@services/api';
import type {ApiError} from '@/types/api';

export interface UseErrorsResult {
  errors: ApiError[];
  /** Show errors in the banner; they auto-dismiss after ERROR_AUTO_CLOSE_MS. */
  showErrors: (errors: ApiError[]) => void;
  clearErrors: () => void;
  fieldErrors: Record<string, string>;
}

export function useErrors(): UseErrorsResult {
  const context = useContext(ErrorContext);
  if (context === undefined) {
    throw new Error('useErrors must be used inside an ErrorProvider');
  }
  return context;
}

/** Shows API failures in the banner; anything else is a bug and rethrown. */
export function useReportApiErrors(): (error: unknown) => void {
  const {showErrors} = useErrors();
  return useCallback(
    (error: unknown): void => {
      if (isApiErrorArray(error)) {
        showErrors(error);
        return;
      }
      throw error;
    },
    [showErrors],
  );
}
