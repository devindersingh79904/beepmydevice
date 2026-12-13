/** The signed-in session: the one source of truth for "is anyone signed in". */

import {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import type {Dispatch, ReactElement, ReactNode, SetStateAction} from 'react';

import {AUTH_STRINGS} from '@/constants/strings';
import * as authService from '@/services/auth.service';
import type {Session} from '@/types/models';
import {setUnauthorizedHandler} from '@/utils/api-client';
import {STORAGE_KEYS} from '@/utils/constants';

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

/** Same signed-in account in the same Terms state; the expiry may differ. */
function sameAccount(a: Session | null, b: Session | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.user_id === b.user_id && a.email === b.email && a.terms_version === b.terms_version;
}

/**
 * Keeps `setSession` in step with everything outside this tab's own calls:
 * the stored session on mount, the interceptor ending it, and other tabs.
 */
function useSessionSync(setSession: Dispatch<SetStateAction<Session | null>>): void {
  // The server rejected the token, so unlike signOut there is no logout call.
  useEffect(() => {
    setUnauthorizedHandler(() => setSession(null));
    return () => setUnauthorizedHandler(null);
  }, [setSession]);

  // Tabs share one stored session (R-007): follow another tab's sign-in,
  // sign-out, Terms acceptance or refresh rather than acting on a stale copy.
  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key === STORAGE_KEYS.SESSION || event.key === null) {
        const stored = authService.restoreSession();
        // A refresh elsewhere only moves the expiry; keeping the same object
        // spares every consumer keyed on the session a refetch.
        setSession(current => (sameAccount(current, stored) ? current : stored));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [setSession]);
}

export function AuthProvider({children}: {children: ReactNode}): ReactElement {
  const [session, setSession] = useState<Session | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setSession(authService.restoreSession());
    setRestoring(false);
  }, []);

  useSessionSync(setSession);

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
