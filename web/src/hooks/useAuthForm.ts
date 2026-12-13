/**
 * The sign-in card's state: which of its three modes is showing, the fields,
 * and what a submit does in each (QUAL-017, QUAL-018). AUTH_* errors are shown
 * here, the only place they do not end a session.
 */

import {useState} from 'react';
import type {FormEvent} from 'react';

import {useAuth} from '@/contexts/AuthContext';
import {useApiErrors} from '@/hooks/useApiErrors';
import {useAsyncAction} from '@/hooks/useAsyncAction';
import * as authService from '@/services/auth.service';

export type AuthMode = 'login' | 'register' | 'forgot';

/** The request fields this form draws; a VAL_* error on any of them goes under it. */
const AUTH_FIELDS = ['email', 'password', 'terms_version'] as const;

export interface AuthForm {
  mode: AuthMode;
  switchTo: (next: AuthMode) => void;
  email: string;
  setEmail: (value: string) => void;
  password: string;
  setPassword: (value: string) => void;
  confirm: string;
  setConfirm: (value: string) => void;
  hasAgreed: boolean;
  setAgreed: (value: boolean) => void;
  /** The confirmation differs from the password (register only; never sent). */
  mismatch: boolean;
  /** A reset link was requested; the reply must not say whether the address exists. */
  sent: boolean;
  busy: boolean;
  errors: ReturnType<typeof useApiErrors>;
  submit: (event: FormEvent) => Promise<void>;
}

export function useAuthForm(): AuthForm {
  const {signIn, signUp} = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [sent, setSent] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [hasAgreed, setAgreed] = useState(false);
  const errors = useApiErrors({showAuthErrors: true, fields: AUTH_FIELDS});
  const {busy, run} = useAsyncAction(errors.capture);

  const switchTo = (next: AuthMode): void => {
    setMode(next);
    setSent(false);
    setMismatch(false);
    setConfirm('');
    // Consent is per submission; never carry it across a mode switch.
    setAgreed(false);
    errors.clear();
  };

  const perform = async (): Promise<void> => {
    if (mode === 'login') {
      await signIn(email, password);
    } else if (mode === 'register') {
      await signUp(email, password);
    } else {
      await authService.forgotPassword(email);
      setSent(true);
    }
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    errors.clear();
    const differs = mode === 'register' && password !== confirm;
    setMismatch(differs);
    if (!differs) {
      await run(perform);
    }
  };

  return {
    mode, switchTo, email, setEmail, password, setPassword, confirm, setConfirm,
    hasAgreed, setAgreed, mismatch, sent, busy, errors, submit,
  };
}
