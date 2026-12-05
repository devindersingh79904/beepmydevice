export interface User {
  user_id: string;
  email: string;
  created_at: string;
  /** The terms version this account accepted; asked again when it is not current. */
  terms_version: string | null;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  /** TERMS_VERSION; the server refuses a sign-up without it (VAL_005). */
  terms_version: string;
}

/** Returned by register, login and refresh. `token` is the short-lived access token. */
export interface AuthToken {
  user_id: string;
  token: string;
  token_type: string;
  expires_at: string;
  /** Renews `token` once at POST /auth/refresh, then is replaced (FEAT-003). */
  refresh_token: string;
  refresh_expires_at: string;
  terms_version: string | null;
}

export interface TermsAcceptance {
  terms_version: string;
  terms_accepted_at: string;
}

/** The phone signing out, so the server stops alerting it (REL-015). */
export interface LogoutRequest {
  device_id?: string;
}

export interface DeleteAccountRequest {
  password: string;
}

export interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

export interface ChangePasswordRequest {
  current_password: string;
  new_password: string;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ResetPasswordRequest {
  token: string;
  new_password: string;
}

export interface NotificationPreferences {
  notifications_enabled: boolean;
  sound_enabled: boolean;
  vibration_enabled: boolean;
  /** Read by the server, which picks the Android notification channel from it. */
  alert_on_silent: boolean;
}

export type NotificationPreferencesUpdate = Partial<NotificationPreferences>;
