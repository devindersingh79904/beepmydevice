/** The signed-in session: the one source of truth for "is anyone signed in". */

import {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import type {ReactElement, ReactNode} from 'react';

import {AUTH_STRINGS} from '@/constants/strings';
import * as authService from '@/services/auth.service';
import type {Session} from '@/types/models';
import {setUnauthorizedHandler} from '@/utils/api-client';

interface AuthContextValue {
  session: Session | null;
  /** True until the stored session has been checked, so nothing flashes. */
  restoring: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Accepts the current Terms for the signed-in session. */
  acceptTerms: () => Promise<void>;
  /** Deletes the account, then signs out with {@link notice} set. Throws on a wrong password. */
  deleteAccount: (password: string) => Promise<void>;
  /** A one-off message for the sign-in screen, such as "your account was deleted". */
  notice: string | null;
  clearNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({children}: {children: ReactNode}): ReactElement {
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setSession(authService.restoreSession());
    setRestoring(false);
  }, []);

  // The server rejected the token, so unlike signOut there is no logout call.
  const handleUnauthorized = useCallback(() => {
    setSession(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
    return () => setUnauthorizedHandler(null);
  }, [handleUnauthorized]);

  const signIn = useCallback(async (email: string, password: string) => {
    setSession(await authService.login(email, password));
    setNotice(null);
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    setSession(await authService.register(email, password));
  }, []);

  const signOut = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      setSession(null);
    }
  }, []);

  const acceptTerms = useCallback(async () => {
    if (session !== null) {
      setSession(await authService.acceptTerms(session));
    }
  }, [session]);

  const deleteAccount = useCallback(async (password: string) => {
    await authService.deleteAccount(password);
    setNotice(AUTH_STRINGS.ACCOUNT_DELETED);
    setSession(null);
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      restoring,
      signIn,
      signUp,
      signOut,
      acceptTerms,
      deleteAccount,
      notice,
      clearNotice,
    }),
    [session, restoring, signIn, signUp, signOut, acceptTerms, deleteAccount, notice, clearNotice],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** The session context. Throws outside the provider. */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return context;
}
