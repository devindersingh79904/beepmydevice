/**
 * Password changes for the screens that make them: Profile changes it,
 * Forgot password asks for a reset link. Kept here so neither screen calls
 * the auth service directly.
 */

import {useCallback} from 'react';

import {isApiErrorArray} from '@services/api';
import * as authService from '@services/auth';
import type {ChangePasswordRequest} from '@/types/user';
import {getLogger} from '@utils/logger';

import {useErrors} from './useErrors';

const logger = getLogger('use-password');

/**
 * changed: done. refused: the server said no, and its errors are already in
 * the banner or on the field. failed: anything else; the caller says so.
 */
export type ChangePasswordOutcome = 'changed' | 'refused' | 'failed';

export interface UsePasswordResult {
  changePassword: (
    payload: ChangePasswordRequest,
  ) => Promise<ChangePasswordOutcome>;
  /**
   * True once the server has accepted the request. Its answer is the same
   * whether or not the address has an account, so success says nothing about
   * that. False when it was refused or never arrived (offline, rate limited,
   * a malformed address): those errors are account-independent and already in
   * the banner, so the caller stays on the form. Anything that is not an
   * ApiError[] is a bug and rejects.
   */
  requestPasswordReset: (email: string) => Promise<boolean>;
}

export function usePassword(): UsePasswordResult {
  const {showErrors} = useErrors();

  const changePassword = useCallback(
    async (payload: ChangePasswordRequest): Promise<ChangePasswordOutcome> => {
      try {
        await authService.changePassword(payload);
        return 'changed';
      } catch (error) {
        if (isApiErrorArray(error)) {
          showErrors(error);
          return 'refused';
        }
        logger.error('Password change failed unexpectedly', error);
        return 'failed';
      }
    },
    [showErrors],
  );

  const requestPasswordReset = useCallback(
    async (email: string): Promise<boolean> => {
      try {
        await authService.forgotPassword(email);
        return true;
      } catch (error) {
        if (isApiErrorArray(error)) {
          showErrors(error);
          return false;
        }
        throw error;
      }
    },
    [showErrors],
  );

  return {changePassword, requestPasswordReset};
}
