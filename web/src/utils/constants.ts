/**
 * Every constant the dashboard uses. Those shared with the backend or the
 * mobile app are marked, and change in every place at once.
 */

/** API paths. Canvas features with no endpoint (profile, custom message) are not drawn. */
export const API_ROUTES = {
  REGISTER: '/auth/register',
  LOGIN: '/auth/login',
  LOGOUT: '/auth/logout',
  REFRESH: '/auth/refresh',
  CHANGE_PASSWORD: '/auth/change-password',
  FORGOT_PASSWORD: '/auth/forgot-password',
  RESET_PASSWORD: '/auth/reset-password',
  ACCEPT_TERMS: '/auth/terms',
  ACCOUNT: '/auth/account',
  PREFERENCES: '/auth/preferences',
  PROFILE: '/auth/profile',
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
  NETWORK_CURRENT: '/networks/current',
} as const;

/** Longest network name PATCH /networks/current accepts. Shared with the backend. */
export const NETWORK_NAME_MAX_LENGTH = 64;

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
  /* Public, and reachable signed in: the link arrives by email. The backend's
     PASSWORD_RESET_URL_BASE points here, so the path must not change. */
  RESET_PASSWORD: '/reset-password',
} as const;

// The legal pages are static HTML, not client routes: see `LEGAL_PATHS` in `@/legal/documents`.

/** Shared with the backend and the mobile app (`MIN_PASSWORD_LENGTH`). */
export const MIN_PASSWORD_LENGTH = 8;

// The API base URL and socket path live in `@/config/env`; reading them here
// would create an import cycle through the logger.

/** Shared with the mobile app (`frontend/src/utils/constants.ts`). */
export const API_TIMEOUT_MS = 10_000;
/** Renew the access token this long before it expires. Shared with the mobile app. */
export const TOKEN_REFRESH_LEEWAY_MS = 60_000;
/** The Web Lock every tab takes to refresh the session (R-007, `utils/refresh-lock.ts`). */
export const REFRESH_LOCK_NAME = 'bmd.auth.refresh';
/** Without Web Locks, how often a tab waiting on another's refresh looks again. */
export const REFRESH_LEASE_POLL_MS = 250;
export const CORRELATION_ID_HEADER = 'X-Correlation-ID';
export const AUTHORIZATION_HEADER = 'Authorization';

/** Shared with the backend (`OFFLINE_THRESHOLD_SECONDS`) and the mobile app (`HEARTBEAT_INTERVAL_MS`). */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/** `MAX_PAGE_SIZE` is enforced server-side; asking for more 422s. */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const FIRST_PAGE = 1;

/**
 * Most devices one `POST /alerts/send` may name; more 422s. Shared with the
 * backend (`MAX_ALERT_TARGETS`, one page of the device list): change together.
 * An empty list, the whole network, is how a sender reaches more.
 */
export const MAX_ALERT_TARGETS = MAX_PAGE_SIZE;

export const BANNER_AUTO_DISMISS_MS = 5_000;

/** Rows of one device's alert history per page in its details (FEAT-013). */
export const DEVICE_HISTORY_PAGE_SIZE = 10;

/**
 * What GET /devices/{id} answers once the caller may no longer see a device:
 * DEVICE_001 it was removed, AUTH_004 it, or the caller, left the network.
 */
export const DEVICE_GONE_CODES: readonly string[] = ['DEVICE_001', 'AUTH_004'];

/** Status-socket reconnect backoff: doubles from the floor up to the cap. */
export const WS_RECONNECT_MIN_MS = 1_000;
export const WS_RECONNECT_MAX_MS = 30_000;

/**
 * The application close code the server sends a status socket it evicted
 * because the same session opened too many (BE-030, the per-session cap): the
 * session is live in another tab or window. Not reconnected automatically,
 * or two tabs would evict each other forever. Mirrored in
 * `backend/src/utils/constants.py` and `frontend/src/utils/constants.ts`;
 * change all three together.
 */
export const WS_SUPERSEDED = 4001;

/**
 * The `type` of a /ws/status frame. Shared with the backend (`WsEvent`) and the
 * mobile app (`WS_EVENTS`). `device_status` patches one listed device; any
 * other type means "refetch the list".
 */
export const WS_EVENTS = {
  SUBSCRIBED: 'subscribed',
  DEVICE_STATUS: 'device_status',
  DEVICE_ADDED: 'device_added',
  DEVICE_REMOVED: 'device_removed',
} as const;

/** Matches the mobile app. */
export const BATTERY_LOW_THRESHOLD = 20;

export const ACTIVITY_WINDOW_DAYS = 7;

/** Rows of the alert-activity sample the Activity screen lists as recent. */
export const RECENT_ACTIVITY_ROWS = 8;

/** Alert rows the Activity screen aggregates over; there is no statistics endpoint. */
export const ACTIVITY_SAMPLE_SIZE = MAX_PAGE_SIZE;

/**
 * The token keys are read and written only through `utils/credentials.ts`.
 * They stay in localStorage by decision D5, mitigated by the CSP, short access
 * tokens, rotating refresh tokens and server-side revocation.
 */
export const STORAGE_KEYS = {
  AUTH_TOKEN: 'bmd.auth.token',
  AUTH_TOKEN_EXPIRES_AT: 'bmd.auth.token.expires',
  REFRESH_TOKEN: 'bmd.auth.refresh',
  SESSION: 'bmd.auth.session',
  /** The cross-tab refresh lease, used only where Web Locks are missing. */
  REFRESH_LEASE: 'bmd.auth.refresh.lease',
  CORRELATION_ID: 'bmd.correlation.id',
} as const;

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
