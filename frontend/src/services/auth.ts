/** Authentication API calls and token persistence. */

import type {
  AuthToken,
  ChangePasswordRequest,
  ForgotPasswordRequest,
  LoginRequest,
  NotificationPreferences,
  NotificationPreferencesUpdate,
  RegisterRequest,
  ResetPasswordRequest,
  User,
} from '@/types/user';
import {API_ROUTES, STORAGE_KEYS} from '@utils/constants';
import {getLogger} from '@utils/logger';
import {clearAll, getItem, setItem} from '@utils/storage';

import {get, post, put} from './api';

const logger = getLogger('auth-service');

async function persist(token: AuthToken, email: string): Promise<void> {
  await setItem(STORAGE_KEYS.AUTH_TOKEN, token.token);
  await setItem<User>(STORAGE_KEYS.USER, {
    user_id: token.user_id,
    email,
    // Not in the token response; display only.
    created_at: new Date().toISOString(),
  });
}

export async function register(payload: RegisterRequest): Promise<AuthToken> {
  const token = await post<RegisterRequest, AuthToken>(
    API_ROUTES.REGISTER,
    payload,
  );
  await persist(token, payload.email);
  logger.info('Registered and signed in');
  return token;
}

export async function login(payload: LoginRequest): Promise<AuthToken> {
  const token = await post<LoginRequest, AuthToken>(API_ROUTES.LOGIN, payload);
  await persist(token, payload.email);
  logger.info('Signed in');
  return token;
}

/** Clears local storage even if the network call fails. */
export async function logout(): Promise<void> {
  try {
    await post<Record<string, never>, unknown>(API_ROUTES.LOGOUT, {});
  } catch (error) {
    logger.warn('Logout call failed; clearing local session anyway');
  } finally {
    await clearAll();
  }
}

export async function getStoredToken(): Promise<string | null> {
  return getItem<string>(STORAGE_KEYS.AUTH_TOKEN);
}

export async function getStoredUser(): Promise<User | null> {
  return getItem<User>(STORAGE_KEYS.USER);
}

export async function changePassword(
  payload: ChangePasswordRequest,
): Promise<void> {
  await put<ChangePasswordRequest, unknown>(
    API_ROUTES.CHANGE_PASSWORD,
    payload,
  );
  logger.info('Password changed');
}

/** Resolves the same whether or not the address has an account. */
export async function forgotPassword(email: string): Promise<void> {
  await post<ForgotPasswordRequest, unknown>(API_ROUTES.FORGOT_PASSWORD, {
    email,
  });
}

export async function resetPassword(
  payload: ResetPasswordRequest,
): Promise<void> {
  await post<ResetPasswordRequest, unknown>(API_ROUTES.RESET_PASSWORD, payload);
}

export async function getPreferences(): Promise<NotificationPreferences> {
  return get<NotificationPreferences>(API_ROUTES.PREFERENCES);
}

/** Sends only the toggles that changed. */
export async function updatePreferences(
  changes: NotificationPreferencesUpdate,
): Promise<NotificationPreferences> {
  return put<NotificationPreferencesUpdate, NotificationPreferences>(
    API_ROUTES.PREFERENCES,
    changes,
  );
}
