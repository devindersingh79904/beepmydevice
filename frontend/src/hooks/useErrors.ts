import {useContext} from 'react';

import {ErrorContext} from '@context/ErrorContext';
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
