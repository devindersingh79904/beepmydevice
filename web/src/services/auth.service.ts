/** Authentication: owns the API shape and the token's lifetime. */

import {TERMS_VERSION} from '@/legal/documents';
import type {
  AuthToken,
  NotificationPreferences,
  NotificationPreferencesUpdate,
  TermsAcceptance,
  UserProfile,
} from '@/types/models';
import type {Session} from '@/types/models';
import {API_ROUTES, STORAGE_KEYS} from '@/utils/constants';
import {del, get, patch, post, put} from '@/utils/api-client';
import {clearSessionTokens, saveSessionTokens} from '@/utils/credentials';
import {getJson, removeItem, setJson} from '@/utils/storage';

/**
 * The email is stored because the API never returns it; it is display text only.
 * The session lasts as long as its refresh token, renewed by every refresh.
 */
function storeSession(token: AuthToken, email: string): Session {
  const session: Session = {
    user_id: token.user_id,
    email,
    expires_at: token.refresh_expires_at,
    terms_version: token.terms_version,
  };
  setJson(STORAGE_KEYS.SESSION, session);
  saveSessionTokens(token);
  return session;
}

export function clearSession(): void {
  clearSessionTokens();
  removeItem(STORAGE_KEYS.SESSION);
}

/** The stored session, if unexpired. The local expiry check is a courtesy, not security. */
export function restoreSession(): Session | null {
  const session = getJson<Session>(STORAGE_KEYS.SESSION);
  if (session === null) {
    return null;
  }

  const expiry = Date.parse(session.expires_at);
  if (!Number.isNaN(expiry) && expiry <= Date.now()) {
    clearSession();
    return null;
  }

  return session;
}

export async function login(email: string, password: string): Promise<Session> {
  const token = await post<AuthToken>(API_ROUTES.LOGIN, {email, password});
  return storeSession(token, email);
}

/** The backend signs the new user in and returns a token. Only called once the Terms box is ticked. */
export async function register(email: string, password: string): Promise<Session> {
  const token = await post<AuthToken>(API_ROUTES.REGISTER, {
    email,
    password,
    terms_version: TERMS_VERSION,
  });
  return storeSession(token, email);
}

/** Records acceptance of the current Terms and updates the stored session to match. */
export async function acceptTerms(session: Session): Promise<Session> {
  const accepted = await post<TermsAcceptance>(API_ROUTES.ACCEPT_TERMS, {
    terms_version: TERMS_VERSION,
  });
  const updated: Session = {...session, terms_version: accepted.terms_version};
  setJson(STORAGE_KEYS.SESSION, updated);
  return updated;
}

/** Deletes the account and everything it owns; the server revokes the token, so the session goes too. */
export async function deleteAccount(password: string): Promise<void> {
  await del(API_ROUTES.ACCOUNT, {password});
  clearSession();
}

/** Consumes a reset link's token. Needs no session. */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await post(API_ROUTES.RESET_PASSWORD, {token, new_password: newPassword});
}

/** Revokes the token server-side; the local session is cleared even if that fails. */
export async function logout(): Promise<void> {
  try {
    await post(API_ROUTES.LOGOUT);
  } finally {
    clearSession();
  }
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await put(API_ROUTES.CHANGE_PASSWORD, {
    current_password: currentPassword,
    new_password: newPassword,
  });
}

/** Answers identically for unknown addresses; the UI must not reveal whether it was found. */
export async function forgotPassword(email: string): Promise<void> {
  await post(API_ROUTES.FORGOT_PASSWORD, {email});
}

export async function getPreferences(): Promise<NotificationPreferences> {
  return get<NotificationPreferences>(API_ROUTES.PREFERENCES);
}

/** Partial: send only what changed. Enforced server-side. */
export async function updatePreferences(
  updates: NotificationPreferencesUpdate,
): Promise<NotificationPreferences> {
  return put<NotificationPreferences>(API_ROUTES.PREFERENCES, updates);
}

export async function getProfile(): Promise<UserProfile> {
  return get<UserProfile>(API_ROUTES.PROFILE);
}

export async function updateProfile(displayName: string | null): Promise<UserProfile> {
  return patch<UserProfile>(API_ROUTES.PROFILE, {display_name: displayName});
}
