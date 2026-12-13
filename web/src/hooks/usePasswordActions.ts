/**
 * The password writes, behind hooks so pages never call the auth service
 * (QUAL-018). Each resolves true on success; failures go to `onError`.
 */

import {useCallback} from 'react';

import {useAsyncAction} from '@/hooks/useAsyncAction';
import * as authService from '@/services/auth.service';

interface PasswordAction<Args extends unknown[]> {
  busy: boolean;
  submit: (...args: Args) => Promise<boolean>;
}

/** Settings › Password: needs the current password (a stolen token alone cannot lock anyone out). */
export function useChangePassword(
  onError: (error: unknown) => void,
): PasswordAction<[current: string, next: string]> {
  const {busy, run} = useAsyncAction(onError);
  const submit = useCallback(
    (current: string, next: string) => run(() => authService.changePassword(current, next)),
    [run],
  );
  return {busy, submit};
}

/** The reset-link page: spends the link's single-use token. */
export function useResetPassword(
  onError: (error: unknown) => void,
): PasswordAction<[token: string, password: string]> {
  const {busy, run} = useAsyncAction(onError);
  const submit = useCallback(
    (token: string, password: string) => run(() => authService.resetPassword(token, password)),
    [run],
  );
  return {busy, submit};
}
