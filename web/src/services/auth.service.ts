/** Authentication: owns the API shape and the token's lifetime. */

import type {AuthToken, NotificationPreferences} from '@/types/models';
import type {Session} from '@/types/models';
import {API_ROUTES, STORAGE_KEYS} from '@/utils/constants';
import {get, post, put} from '@/utils/api-client';
import {getJson, removeItem, setItem, setJson} from '@/utils/storage';

/** The email is stored because the API never returns it; it is display text only. */
function storeSession(token: AuthToken, email: string): Session {
  const session: Session = {
    user_id: token.user_id,
    email,
    expires_at: token.expires_at,
  };
  setItem(STORAGE_KEYS.AUTH_TOKEN, token.token);
  setJson(STORAGE_KEYS.SESSION, session);
  return session;
}

export function clearSession(): void {
  removeItem(STORAGE_KEYS.AUTH_TOKEN);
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

/** The backend signs the new user in and returns a token. */
export async function register(email: string, password: string): Promise<Session> {
  const token = await post<AuthToken>(API_ROUTES.REGISTER, {email, password});
  return storeSession(token, email);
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
  patch: Partial<NotificationPreferences>,
): Promise<NotificationPreferences> {
  return put<NotificationPreferences>(API_ROUTES.PREFERENCES, patch);
}
