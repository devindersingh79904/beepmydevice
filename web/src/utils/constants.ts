/**
 * Every constant the dashboard uses. Those shared with the backend or the
 * mobile app are marked, and change in every place at once.
 */

import type {AlertStatus, DeviceStatus, DeviceType} from '@/types/models';

/** API paths. Unserved features (profile, avatar) are rendered disabled instead. */
export const API_ROUTES = {
  REGISTER: '/auth/register',
  LOGIN: '/auth/login',
  LOGOUT: '/auth/logout',
  CHANGE_PASSWORD: '/auth/change-password',
  FORGOT_PASSWORD: '/auth/forgot-password',
  RESET_PASSWORD: '/auth/reset-password',
  PREFERENCES: '/auth/preferences',
  DEVICE_LIST: '/devices/list',
  DEVICE_DETAIL: (id: string): string => `/devices/${id}`,
  DEVICE_DISCOVERED: '/devices/discovered',
  DEVICE_DISCOVERED_DETAIL: (id: string): string => `/devices/discovered/${id}`,
  ALERT_SEND: '/alerts/send',
  ALERT_LOGS: '/alerts/logs',
  ALERT_LOGS_FOR_DEVICE: (id: string): string => `/alerts/logs/device/${id}`,
  NETWORK_INVITES: '/networks/invites',
  NETWORK_INVITE_DETAIL: (id: string): string => `/networks/invites/${id}`,
  NETWORK_JOIN: '/networks/join',
  NETWORK_MEMBERS: '/networks/members',
  NETWORK_MEMBER_DETAIL: (userId: string): string => `/networks/members/${userId}`,
  NETWORK_MEMBERSHIPS: '/networks/memberships',
  NETWORK_MEMBERSHIP_DETAIL: (wifiId: string): string => `/networks/memberships/${wifiId}`,
} as const;

/** Symbols in an invite code, separators excluded. Must match INVITE_CODE_LENGTH on the backend. */
export const INVITE_CODE_LENGTH = 10;

/** Client-side routes. */
export const ROUTES = {
  DASHBOARD: '/',
  DEVICES: '/devices',
  ACTIVITY: '/activity',
  ALERTS: '/alerts',
  SETTINGS: '/settings',
  LOGIN: '/login',
  /* Public: app store listings link to it from outside the product. */
  PRIVACY: '/privacy',
} as const;

/** The values the privacy policy states. `ADDRESS` is deliberately absent; see `PrivacyPage`. */
export const LEGAL = {
  /** ISO, rendered through `longDate` so the locale cannot reorder day and month. */
  LAST_UPDATED: '2026-09-04',
  EFFECTIVE_FROM: '2026-09-04',
  PRIVACY_EMAIL: 'privacy@beepmydevice.com',
  WEBSITE: 'https://beepmydevice.com',
  GOOGLE_PRIVACY_URL: 'https://policies.google.com/privacy',
  APPLE_PRIVACY_URL: 'https://www.apple.com/privacy/',
  MINIMUM_AGE: 13,
  ACTIVITY_RETENTION_DAYS: 90,
} as const;

// The API base URL and socket path live in `@/config/env`; reading them here
// would create an import cycle through the logger.

/** Shared with the mobile app (`frontend/src/utils/constants.ts`). */
export const API_TIMEOUT_MS = 10_000;
export const CORRELATION_ID_HEADER = 'X-Correlation-ID';
export const AUTHORIZATION_HEADER = 'Authorization';

/** Shared with the backend (`OFFLINE_THRESHOLD_SECONDS`) and the mobile app (`HEARTBEAT_INTERVAL_MS`). */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/** `MAX_PAGE_SIZE` is enforced server-side; asking for more 422s. */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const FIRST_PAGE = 1;

export const BANNER_AUTO_DISMISS_MS = 5_000;

/** Status-socket reconnect backoff: doubles from the floor up to the cap. */
export const WS_RECONNECT_MIN_MS = 1_000;
export const WS_RECONNECT_MAX_MS = 30_000;

/** Matches the mobile app. */
export const BATTERY_LOW_THRESHOLD = 20;

export const ACTIVITY_WINDOW_DAYS = 7;

/** Alert rows the Activity screen aggregates over; there is no statistics endpoint. */
export const ACTIVITY_SAMPLE_SIZE = MAX_PAGE_SIZE;

export const STORAGE_KEYS = {
  AUTH_TOKEN: 'bmd.auth.token',
  SESSION: 'bmd.auth.session',
  CORRELATION_ID: 'bmd.correlation.id',
} as const;

export const DEVICE_TYPE_LABEL: Record<DeviceType, string> = {
  ios: 'iOS',
  android: 'Android',
  windows: 'Windows',
  macos: 'macOS',
};

export const DEVICE_STATUS_LABEL: Record<DeviceStatus, string> = {
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  UNKNOWN: 'Off network',
};

export const ALERT_STATUS_LABEL: Record<AlertStatus, string> = {
  SENT: 'Sent',
  RECEIVED: 'Received',
  FAILED: 'Failed',
};

/** Copy for canvas controls drawn disabled because the API cannot serve them yet. */
export const NOT_YET_AVAILABLE = 'Not available yet — no endpoint for this in Phase 1.';

/* --- time ---------------------------------------------------------------- */

export const MS_PER_SECOND = 1_000;
export const SECONDS_PER_MINUTE = 60;
export const MINUTES_PER_HOUR = 60;
export const HOURS_PER_DAY = 24;

export const MINUTE_MS = SECONDS_PER_MINUTE * MS_PER_SECOND;
export const HOUR_MS = MINUTES_PER_HOUR * MINUTE_MS;
export const DAY_MS = HOURS_PER_DAY * HOUR_MS;

/* --- presentation -------------------------------------------------------- */

/** Icon sizes, in pixels. */
export const ICON_SIZE = {
  small: 14,
  medium: 16,
  large: 18,
  xlarge: 20,
} as const;

export const AUTH_MARK_SIZE = 32;

export const SKELETON_ROWS = 4;

/** Characters of a UUID shown when an ID has to appear in the UI. */
export const SHORT_ID_LENGTH = 8;

/* --- logging ------------------------------------------------------------ */

/** Quietest first. Matches the backend's Python levels. */
export const LOG_LEVELS = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

/** DEBUG in dev, INFO in production; inlined at build so debug branches are dropped. */
export const MIN_LOG_LEVEL: LogLevel = import.meta.env.DEV ? 'DEBUG' : 'INFO';

/** Context keys whose values are never logged, matched as lowercase substrings. */
export const LOG_REDACTED_KEYS = [
  'token',
  'password',
  'secret',
  'authorization',
  'apikey',
  'api_key',
] as const;
