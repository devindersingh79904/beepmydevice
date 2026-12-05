/**
 * Application-wide constants. Values marked "must match backend" pair with
 * `backend/src/utils/constants.py` and change together.
 */

// --- Pagination (must match backend) ----------------------------------------
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const FIRST_PAGE = 1;

/**
 * BSSIDs a platform reports instead of the real one, e.g. Android with location
 * services off. Must match PLACEHOLDER_MACS on the backend.
 */
export const PLACEHOLDER_MACS: readonly string[] = [
  '00:00:00:00:00:00',
  '02:00:00:00:00:00',
  'FF:FF:FF:FF:FF:FF',
];

// --- Timing -----------------------------------------------------------------
/** Heartbeat cadence. Must match HEARTBEAT_INTERVAL_SECONDS on the backend. */
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const ERROR_AUTO_CLOSE_MS = 5_000;
export const API_TIMEOUT_MS = 10_000;

// --- WebSocket reconnection -------------------------------------------------
export const WS_RECONNECT_BASE_DELAY_MS = 1_000;
export const WS_RECONNECT_MAX_DELAY_MS = 30_000;
export const WS_MAX_RECONNECT_ATTEMPTS = 10;

// --- Validation (must match backend) ----------------------------------------
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

// --- Battery thresholds for the indicator colour ----------------------------
export const BATTERY_LOW_THRESHOLD = 20;
export const BATTERY_MEDIUM_THRESHOLD = 50;
export const BATTERY_FULL = 100;

// --- HTTP headers -----------------------------------------------------------
export const CORRELATION_ID_HEADER = 'X-Correlation-ID';
export const AUTHORIZATION_HEADER = 'Authorization';

// --- AsyncStorage keys ------------------------------------------------------
export const STORAGE_KEYS = {
  AUTH_TOKEN: '@beepmydevice/auth_token',
  USER: '@beepmydevice/user',
  DEVICE_ID: '@beepmydevice/device_id',
  CORRELATION_ID: '@beepmydevice/correlation_id',
} as const;

// --- API paths --------------------------------------------------------------
export const API_ROUTES = {
  REGISTER: '/auth/register',
  LOGIN: '/auth/login',
  LOGOUT: '/auth/logout',
  CHANGE_PASSWORD: '/auth/change-password',
  FORGOT_PASSWORD: '/auth/forgot-password',
  RESET_PASSWORD: '/auth/reset-password',
  PREFERENCES: '/auth/preferences',
  DEVICE_REGISTER: '/devices/register',
  DEVICE_LIST: '/devices/list',
  DEVICE_DETAIL: (id: string): string => `/devices/${id}`,
  DEVICE_HEARTBEAT: (id: string): string => `/devices/${id}/heartbeat`,
  DEVICE_SCAN: '/devices/scan',
  DEVICE_DISCOVERED: '/devices/discovered',
  DEVICE_DISCOVERED_DETAIL: (id: string): string => `/devices/discovered/${id}`,
  ALERT_SEND: '/alerts/send',
  ALERT_LOGS: '/alerts/logs',
  ALERT_LOGS_FOR_DEVICE: (id: string): string => `/alerts/logs/device/${id}`,
  NETWORK_INVITES: '/networks/invites',
  NETWORK_INVITE_DETAIL: (id: string): string => `/networks/invites/${id}`,
  NETWORK_MEMBERS: '/networks/members',
  NETWORK_MEMBER_DETAIL: (userId: string): string =>
    `/networks/members/${userId}`,
  NETWORK_MEMBERSHIPS: '/networks/memberships',
  NETWORK_MEMBERSHIP_DETAIL: (wifiId: string): string =>
    `/networks/memberships/${wifiId}`,
  WS_STATUS: '/ws/status',
} as const;

// --- Network invites (must match backend) -----------------------------------
/** Symbols in a code, separators excluded. Must match INVITE_CODE_LENGTH. */
export const INVITE_CODE_LENGTH = 10;
/** Room for spaces and dashes typed around a code. Must match INVITE_CODE_INPUT_MAX_LENGTH. */
export const INVITE_CODE_INPUT_MAX_LENGTH = 32;

// --- UI timings (presentation only) -----------------------------------------
export const TOAST_DURATION_MS = 3_000;
export const MODAL_ANIMATION_MS = 300;
export const BANNER_ANIMATION_MS = 200;
export const TOGGLE_ANIMATION_MS = 150;

// --- Password strength meter ------------------------------------------------
export const STRONG_PASSWORD_LENGTH = 12;
/** Bars in the meter, and so the maximum score. */
export const PASSWORD_STRENGTH_LEVELS = 3;

// --- Relative time formatting -----------------------------------------------
export const SECONDS_PER_MINUTE = 60;
export const MINUTES_PER_HOUR = 60;
export const HOURS_PER_DAY = 24;
export const MS_PER_SECOND = 1_000;

// --- Platform ---------------------------------------------------------------
/** Android 13, which introduced POST_NOTIFICATIONS; asking below it errors. */
export const ANDROID_NOTIFICATION_PERMISSION_SDK = 33;

// --- App metadata -----------------------------------------------------------
/** Keep in step with package.json. */
export const APP_VERSION = '1.0.0';

// --- Legal ------------------------------------------------------------------
/** Privacy policy values. Must match `LEGAL` in `web/src/utils/constants.ts`. */
export const LEGAL = {
  LAST_UPDATED: '2026-09-04',
  PRIVACY_EMAIL: 'privacy@beepmydevice.com',
  ACTIVITY_RETENTION_DAYS: 90,
  MINIMUM_AGE: 13,
} as const;

// --- Alert playback ---------------------------------------------------------
/** WAV: Android decodes it from res/raw with no codec involved. */
export const ALERT_SOUND_FILE = 'alert.wav';
const VIBRATION_BUZZ_MS = 800;
const VIBRATION_GAP_MS = 400;
/** Milliseconds: wait, buzz, wait, buzz… */
export const ALERT_VIBRATION_PATTERN = [
  0,
  VIBRATION_BUZZ_MS,
  VIBRATION_GAP_MS,
  VIBRATION_BUZZ_MS,
  VIBRATION_GAP_MS,
  VIBRATION_BUZZ_MS,
];

// --- WiFi discovery ---------------------------------------------------------
/** Per-address probe timeout; a LAN device answers in milliseconds or not at all. */
export const SWEEP_TIMEOUT_MS = 900;

/** Probes in flight; all 254 at once makes the OS refuse sockets. */
export const SWEEP_CONCURRENCY = 24;

/** `.0` is the network and `.255` the broadcast. */
export const SWEEP_LAST_HOST = 254;

export const MDNS_TIMEOUT_MS = 5_000;

/** Bonjour service types to ask about. A phone advertises none of them. */
export const MDNS_SERVICE_TYPES: readonly string[] = [
  'http',
  'ipp',
  'printer',
  'googlecast',
  'airplay',
  'raop',
  'spotify-connect',
  'workstation',
];
