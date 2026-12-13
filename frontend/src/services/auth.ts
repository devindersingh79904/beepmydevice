/** Authentication API calls and token persistence. */

import type {
  AuthToken,
  ChangePasswordRequest,
  DeleteAccountRequest,
  ForgotPasswordRequest,
  LoginRequest,
  LogoutRequest,
  NotificationPreferences,
  NotificationPreferencesUpdate,
  RegisterRequest,
  ResetPasswordRequest,
  TermsAcceptance,
  User,
} from '@/types/user';
import {API_ROUTES, STORAGE_KEYS} from '@utils/constants';
import {
  clearAllCredentials,
  clearDeviceToken,
  getAccessToken,
  saveSessionTokens,
} from '@utils/credentials';
import {getLogger} from '@utils/logger';
import {clearAll, getItem, setItem} from '@utils/storage';

import {get, post, put, remove} from './api';

const logger = getLogger('auth-service');

/** Signed out or deleted: no credential and no account data stay on the phone. */
async function clearLocalSession(): Promise<void> {
  await clearAllCredentials();
  await clearAll();
}

async function persist(token: AuthToken, email: string): Promise<void> {
  await saveSessionTokens(token);
  // The guest row it authorised is replaced by this account's registration.
  await clearDeviceToken();
  await setItem<User>(STORAGE_KEYS.USER, {
    user_id: token.user_id,
    email,
    // Not in the token response; display only.
    created_at: new Date().toISOString(),
    terms_version: token.terms_version,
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

/**
 * Ends the session and names this phone, whose push token the server then
 * clears: it stops ringing for this account (REL-015). The local session goes
 * either way.
 */
export async function logout(): Promise<void> {
  try {
    const deviceId = await getItem<string>(STORAGE_KEYS.DEVICE_ID);
    await post<LogoutRequest, unknown>(
      API_ROUTES.LOGOUT,
      deviceId === null ? {} : {device_id: deviceId},
    );
  } catch {
    logger.warn('Logout call failed; clearing local session anyway');
  } finally {
    await clearLocalSession();
  }
}

/**
 * Records acceptance of `version` and returns the user it was accepted for,
 * updated; null when no user was stored. Only that user's stored record is
 * stamped: if another account signed in while the request was out, the one
 * returned is the previous account, and the stored record is left alone.
 */
export async function acceptTerms(version: string): Promise<User | null> {
  const before = await getStoredUser();
  const accepted = await post<{terms_version: string}, TermsAcceptance>(
    API_ROUTES.ACCEPT_TERMS,
    {terms_version: version},
  );
  const user = await getStoredUser();
  if (user === null) {
    return null;
  }
  if (before !== null && before.user_id !== user.user_id) {
    logger.info('Terms accepted for an account no longer signed in');
    return {...before, terms_version: accepted.terms_version};
  }
  const updated: User = {...user, terms_version: accepted.terms_version};
  await setItem<User>(STORAGE_KEYS.USER, updated);
  logger.info('Terms accepted');
  return updated;
}

/** Deletes the account and everything it owns; needs the password again. */
export async function deleteAccount(password: string): Promise<void> {
  await remove<DeleteAccountRequest>(API_ROUTES.ACCOUNT, {password});
  await clearLocalSession();
  logger.info('Account deleted');
}

export async function getStoredToken(): Promise<string | null> {
  return getAccessToken();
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
