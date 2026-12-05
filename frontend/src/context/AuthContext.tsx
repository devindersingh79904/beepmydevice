/** Authentication provider; restores any persisted session on mount. */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import type {
  AuthState,
  LoginRequest,
  RegisterRequest,
  User,
} from '@/types/user';
import * as authService from '@services/auth';
import {isApiErrorArray} from '@services/api';
import * as notificationService from '@services/notification';
import {setUnauthorizedHandler} from '@utils/api-client';
import {getLogger} from '@utils/logger';

import {ErrorContext} from './ErrorContext';

const logger = getLogger('auth-context');

export interface AuthContextValue extends AuthState {
  login: (payload: LoginRequest) => Promise<void>;
  register: (payload: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | undefined>(
  undefined,
);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({children}: AuthProviderProps): React.JSX.Element {
  const errorContext = useContext(ErrorContext);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setLoading] = useState(true);

  /** Storage is cleared by the caller. */
  const forgetSession = useCallback((): void => {
    setUser(null);
    setToken(null);
    notificationService.stopListening();
  }, []);

  useEffect(() => {
    const restore = async (): Promise<void> => {
      const [storedToken, storedUser] = await Promise.all([
        authService.getStoredToken(),
        authService.getStoredUser(),
      ]);
      // A token with no user is a guest's device token, which is not a session.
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

  const attempt = useCallback(
    async (action: () => Promise<void>): Promise<void> => {
      try {
        await action();
      } catch (error) {
        if (isApiErrorArray(error)) {
          errorContext?.showErrors(error);
          return;
        }
        throw error;
      }
    },
    [errorContext],
  );

  const login = useCallback(
    (payload: LoginRequest): Promise<void> =>
      attempt(async () => {
        const issued = await authService.login(payload);
        setToken(issued.token);
        setUser(await authService.getStoredUser());
      }),
    [attempt],
  );

  const register = useCallback(
    (payload: RegisterRequest): Promise<void> =>
      attempt(async () => {
        const issued = await authService.register(payload);
        setToken(issued.token);
        setUser(await authService.getStoredUser());
      }),
    [attempt],
  );

  const logout = useCallback(async (): Promise<void> => {
    await authService.logout();
    forgetSession();
  }, [forgetSession]);

  const value = useMemo(
    (): AuthContextValue => ({
      user,
      token,
      isAuthenticated: token !== null,
      isLoading,
      login,
      register,
      logout,
    }),
    [isLoading, login, logout, register, token, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
