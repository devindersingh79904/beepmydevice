/** Authentication provider; restores any persisted session on mount. */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';

import {TERMS_VERSION} from '@/constants/legal';
import type {
  AuthState,
  AuthToken,
  LoginRequest,
  RegisterRequest,
  User,
} from '@/types/user';
import {useAsyncAction} from '@hooks/useAsyncAction';
import * as authService from '@services/auth';
import {isApiErrorArray} from '@services/api';
import {setUnauthorizedHandler} from '@utils/api-client';
import {getLogger} from '@utils/logger';

import {ErrorContext} from './ErrorContext';

const logger = getLogger('auth-context');

export interface AuthContextValue extends AuthState {
  login: (payload: LoginRequest) => Promise<void>;
  register: (payload: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
  /** Records acceptance of the current terms for this account. */
  acceptTerms: () => Promise<void>;
  /** Deletes the account and everything it owns, after a password re-check. */
  deleteAccount: (password: string) => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | undefined>(
  undefined,
);

interface AuthProviderProps {
  children: ReactNode;
}

interface StoredSession {
  user: User | null;
  setUser: Dispatch<SetStateAction<User | null>>;
  token: string | null;
  setToken: (token: string | null) => void;
  isLoading: boolean;
  /** Storage is cleared by the caller. */
  forgetSession: () => void;
}

/**
 * The session in React state: restored from storage on mount, and torn down
 * when the api-client reports AUTH_002/AUTH_003.
 */
function useStoredSession(): StoredSession {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setLoading] = useState(true);

  const forgetSession = useCallback((): void => {
    setUser(null);
    setToken(null);
  }, []);

  useEffect(() => {
    const restore = async (): Promise<void> => {
      const [storedToken, storedUser] = await Promise.all([
        authService.getStoredToken(),
        authService.getStoredUser(),
      ]);
      // Both or neither: a token alone is not a session.
      const isSignedIn = storedToken !== null && storedUser !== null;
      setToken(isSignedIn ? storedToken : null);
      setUser(isSignedIn ? storedUser : null);
      setLoading(false);
    };
    restore().catch(error => {
      // An unreadable session is a signed-out one.
      logger.error('Could not restore the session', error);
      setLoading(false);
    });
  }, []);

  // Mirrors the api-client's AUTH_002/AUTH_003 teardown into React state.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      logger.warn('Session rejected by the server; signing out');
      forgetSession();
    });
    return (): void => setUnauthorizedHandler(null);
  }, [forgetSession]);

  return {user, setUser, token, setToken, isLoading, forgetSession};
}

type Attempt = (action: () => Promise<void>) => Promise<void>;

/**
 * Runs an account call: an ApiError[] goes to the banner (when there is one)
 * and resolves; anything else is a bug and rejects (QUAL-019).
 */
function useAttempt(): Attempt {
  const errorContext = useContext(ErrorContext);
  const report = useCallback(
    (error: unknown): void => {
      if (isApiErrorArray(error)) {
        errorContext?.showErrors(error);
        return;
      }
      throw error;
    },
    [errorContext],
  );
  const {run} = useAsyncAction(report);
  return useCallback(
    async (action: () => Promise<void>): Promise<void> => {
      await run(action);
    },
    [run],
  );
}

type SessionActions = Pick<AuthContextValue, 'login' | 'register' | 'logout'>;

function useSessionActions(
  session: StoredSession,
  attempt: Attempt,
): SessionActions {
  const {setToken, setUser, forgetSession} = session;
  /**
   * Token and user land in one render. Set apart, one render had a session
   * with no user, read as unaccepted terms, so a new account was asked to
   * accept again right after sign-up (PLAY-047).
   */
  const startSession = useCallback(
    (issue: () => Promise<AuthToken>): Promise<void> =>
      attempt(async () => {
        const issued = await issue();
        const signedIn = await authService.getStoredUser();
        setToken(issued.token);
        setUser(signedIn);
      }),
    [attempt, setToken, setUser],
  );

  const login = useCallback(
    (payload: LoginRequest): Promise<void> =>
      startSession(() => authService.login(payload)),
    [startSession],
  );

  const register = useCallback(
    (payload: RegisterRequest): Promise<void> =>
      startSession(() => authService.register(payload)),
    [startSession],
  );

  const logout = useCallback(async (): Promise<void> => {
    await authService.logout();
    forgetSession();
  }, [forgetSession]);

  return {login, register, logout};
}

type AccountActions = Pick<AuthContextValue, 'acceptTerms' | 'deleteAccount'>;

function useAccountActions(
  session: StoredSession,
  attempt: Attempt,
): AccountActions {
  const {user, setUser, forgetSession} = session;
  // Read by acceptTerms when its request returns, which may be after a switch.
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const acceptTerms = useCallback(
    (): Promise<void> =>
      attempt(async () => {
        const acceptedFor = userRef.current?.user_id ?? null;
        const updated = await authService.acceptTerms(TERMS_VERSION);
        // Null means no user was stored to update, not that the session
        // ended: the server accepted, so record the version on whoever it
        // was accepted for rather than signing them out. An account switched
        // in while the request was out is left alone: it accepted nothing.
        const owner = updated?.user_id ?? acceptedFor;
        setUser(current =>
          current === null || current.user_id !== owner
            ? current
            : (updated ?? {...current, terms_version: TERMS_VERSION}),
        );
      }),
    [attempt, setUser],
  );

  const deleteAccount = useCallback(
    (password: string): Promise<void> =>
      attempt(async () => {
        await authService.deleteAccount(password);
        forgetSession();
      }),
    [attempt, forgetSession],
  );

  return {acceptTerms, deleteAccount};
}

export function AuthProvider({children}: AuthProviderProps): React.JSX.Element {
  const session = useStoredSession();
  const attempt = useAttempt();
  const {login, register, logout} = useSessionActions(session, attempt);
  const {acceptTerms, deleteAccount} = useAccountActions(session, attempt);
  const {user, token, isLoading} = session;

  const value = useMemo(
    (): AuthContextValue => ({
      user,
      token,
      // Both, so no render can be signed in without knowing who.
      isAuthenticated: token !== null && user !== null,
      isLoading,
      login,
      register,
      logout,
      acceptTerms,
      deleteAccount,
    }),
    [
      acceptTerms,
      deleteAccount,
      isLoading,
      login,
      logout,
      register,
      token,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
