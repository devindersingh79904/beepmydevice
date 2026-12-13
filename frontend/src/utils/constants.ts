/**
 * Application-wide constants. Values marked "must match backend" pair with
 * `backend/src/utils/constants.py` and change together.
 */

import packageJson from '../../package.json';

// --- Pagination (must match backend) ----------------------------------------
/** Mirrored: DEFAULT_PAGE_SIZE in backend/src/utils/constants.py; the app always asks for MAX_PAGE_SIZE. */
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
/**
 * Renew the access token this long before it expires, so a request never
 * carries one that dies in flight. Mirrored in web/src/utils/constants.ts.
 */
export const TOKEN_REFRESH_LEEWAY_MS = 60_000;

// --- Reachability (FEAT-016) -------------------------------------------------
/**
 * How often NetInfo re-probes `HEAD /health` while the API answers: one tiny
 * request a minute, beside a heartbeat every 30 seconds. NetInfo's default.
 */
export const REACHABILITY_CHECK_INTERVAL_MS = 60_000;
/**
 * How often it re-probes while the API does not answer, so the "No
 * connection" strip clears soon after the API is back without polling a
 * dead network every 5 seconds (NetInfo's default).
 */
export const REACHABILITY_RETRY_INTERVAL_MS = 15_000;
/** One probe gives up as an API request would. */
export const REACHABILITY_TIMEOUT_MS = API_TIMEOUT_MS;

// --- WebSocket reconnection -------------------------------------------------
export const WS_RECONNECT_BASE_DELAY_MS = 1_000;
export const WS_RECONNECT_MAX_DELAY_MS = 30_000;
export const WS_MAX_RECONNECT_ATTEMPTS = 10;
/**
 * Application close code for a socket the server evicted because the same
 * session opened too many (BE-030, the per-session cap): the session is live
 * elsewhere. Not reconnected automatically, or two clients of one session
 * would evict each other forever; reconnectNow (foreground, pull-to-refresh)
 * may still open one deliberately. Mirrored in `backend/src/utils/constants.py`
 * and `web/src/utils/constants.ts`; change all three together.
 */
export const WS_SUPERSEDED = 4001;

/**
 * The `type` of a /ws/status frame. Must match WsEvent on the backend.
 * `device_status` patches one listed device; any other type means "refetch".
 */
export const WS_EVENTS = {
  SUBSCRIBED: 'subscribed',
  DEVICE_STATUS: 'device_status',
  DEVICE_ADDED: 'device_added',
  DEVICE_REMOVED: 'device_removed',
} as const;

// --- Validation (must match backend) ----------------------------------------
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
/** `devices.device_name` is String(255); the register request is cut to fit (DB-014). */
export const DEVICE_NAME_MAX_LENGTH = 255;
/** PATCH /networks/current accepts a name of 1..64 characters (FEAT-009). */
export const NETWORK_NAME_MAX_LENGTH = 64;

// --- Battery thresholds for the indicator colour ----------------------------
export const BATTERY_LOW_THRESHOLD = 20;
export const BATTERY_FULL = 100;

// --- HTTP headers -----------------------------------------------------------
export const CORRELATION_ID_HEADER = 'X-Correlation-ID';
export const AUTHORIZATION_HEADER = 'Authorization';

// --- AsyncStorage keys ------------------------------------------------------
export const STORAGE_KEYS = {
  /**
   * Where builds before FE-008 kept the session and a guest's device token.
   * Credentials now live in the Keystore/Keychain (`KEYCHAIN_SERVICES`);
   * `utils/credentials.ts` reads these only to move a value across, once.
   */
  LEGACY_AUTH_TOKEN: '@beepmydevice/auth_token',
  LEGACY_AUTH_TOKEN_EXPIRES_AT: '@beepmydevice/auth_token_expires_at',
  LEGACY_REFRESH_TOKEN: '@beepmydevice/refresh_token',
  LEGACY_DEVICE_TOKEN: '@beepmydevice/device_token',
  USER: '@beepmydevice/user',
  DEVICE_ID: '@beepmydevice/device_id',
  CORRELATION_ID: '@beepmydevice/correlation_id',
  /** The terms version this install accepted while signed out (guests). */
  TERMS_ACCEPTED_VERSION: '@beepmydevice/terms_accepted_version',
  /** The answer to the location disclosure: 'accepted' or 'declined'. */
  LOCATION_DISCLOSURE: '@beepmydevice/location_disclosure',
  /** Set once the notification permission has been asked for. */
  NOTIFICATIONS_ASKED: '@beepmydevice/notifications_asked',
  /** Set when Android stops asking ("don't ask again"); cleared once granted. */
  NOTIFICATIONS_BLOCKED: '@beepmydevice/notifications_blocked',
} as const;

/** Belong to this install, not to a session: kept across sign-out. */
export const INSTALL_STORAGE_KEYS: readonly string[] = [
  STORAGE_KEYS.TERMS_ACCEPTED_VERSION,
  STORAGE_KEYS.LOCATION_DISCLOSURE,
  STORAGE_KEYS.NOTIFICATIONS_ASKED,
  STORAGE_KEYS.NOTIFICATIONS_BLOCKED,
];

// --- Keystore / Keychain entries (FE-008) -------------------------------------
/** One entry per credential, read and written only by `utils/credentials.ts`. */
export const KEYCHAIN_SERVICES = {
  /** The session: access token, its expiry and the refresh token, as JSON. */
  SESSION: 'com.beepmydevice.session',
  /** A guest's heartbeat credential, apart so it never replaces a session (FE-002). */
  DEVICE_TOKEN: 'com.beepmydevice.device_token',
} as const;
/** The keychain's username field; each entry holds one credential, so it is fixed. */
export const KEYCHAIN_ACCOUNT = 'beepmydevice';

// --- API paths --------------------------------------------------------------
export const API_ROUTES = {
  REGISTER: '/auth/register',
  LOGIN: '/auth/login',
  LOGOUT: '/auth/logout',
  REFRESH: '/auth/refresh',
  CHANGE_PASSWORD: '/auth/change-password',
  FORGOT_PASSWORD: '/auth/forgot-password',
  RESET_PASSWORD: '/auth/reset-password',
  PREFERENCES: '/auth/preferences',
  ACCEPT_TERMS: '/auth/terms',
  ACCOUNT: '/auth/account',
  DEVICE_REGISTER: '/devices/register',
  DEVICE_LIST: '/devices/list',
  DEVICE_DETAIL: (id: string): string => `/devices/${id}`,
  DEVICE_HEARTBEAT: (id: string): string => `/devices/${id}/heartbeat`,
  DEVICE_SCAN: '/devices/scan',
  DEVICE_DISCOVERED: '/devices/discovered',
  DEVICE_DISCOVERED_DETAIL: (id: string): string => `/devices/discovered/${id}`,
  ALERT_SEND: '/alerts/send',
  ALERT_LOGS_FOR_DEVICE: (id: string): string => `/alerts/logs/device/${id}`,
  ALERT_RECEIVED: (alertId: string): string => `/alerts/${alertId}/received`,
  /** The caller's network record (FEAT-009); PATCH renames it, admin only. */
  NETWORK_CURRENT: '/networks/current',
  NETWORK_INVITES: '/networks/invites',
  NETWORK_INVITE_DETAIL: (id: string): string => `/networks/invites/${id}`,
  NETWORK_MEMBERS: '/networks/members',
  NETWORK_MEMBER_DETAIL: (userId: string): string =>
    `/networks/members/${userId}`,
  NETWORK_MEMBERSHIPS: '/networks/memberships',
  NETWORK_MEMBERSHIP_DETAIL: (wifiId: string): string =>
    `/networks/memberships/${wifiId}`,
  WS_STATUS: '/ws/status',
  /** Unauthenticated liveness probe; NetInfo's reachability check (FEAT-016). */
  HEALTH: '/health',
} as const;

// --- Network invites (must match backend) -----------------------------------
/** Symbols in a code, separators excluded. Must match INVITE_CODE_LENGTH. */
export const INVITE_CODE_LENGTH = 10;
/** Room for spaces and dashes typed around a code. Must match INVITE_CODE_INPUT_MAX_LENGTH. */
export const INVITE_CODE_INPUT_MAX_LENGTH = 32;

// --- UI timings (presentation only) -----------------------------------------
export const TOAST_DURATION_MS = 3_000;
export const BANNER_ANIMATION_MS = 200;
export const TOGGLE_ANIMATION_MS = 150;
/** One frame at 60 Hz: how often a form reports its scroll position. */
export const SCROLL_EVENT_THROTTLE_MS = 16;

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
/** Opens this app's page in the system notification settings (Android 8+). */
export const ANDROID_APP_NOTIFICATION_SETTINGS =
  'android.settings.APP_NOTIFICATION_SETTINGS';
export const ANDROID_EXTRA_APP_PACKAGE = 'android.provider.extra.APP_PACKAGE';

// --- App metadata -----------------------------------------------------------
/**
 * package.json "version", the one place it is set; android/app/build.gradle
 * reads the same field for versionName.
 */
export const APP_VERSION: string = packageJson.version;
/** This app's Play listing, opened by the update prompt (PLAY-045). */
export const PLAY_STORE_APP_URL = 'market://details?id=';
/** The same listing in a browser, where the Play Store app is missing. */
export const PLAY_STORE_WEB_URL =
  'https://play.google.com/store/apps/details?id=';

// --- Alert playback ---------------------------------------------------------
/**
 * How long an alert rings when nobody stops it. The notification repeats its
 * sound (FLAG_INSISTENT) until Stop, a tap, opening the app, or this.
 */
const ALERT_RING_TIMEOUT_SECONDS = 120;
export const ALERT_RING_TIMEOUT_MS = ALERT_RING_TIMEOUT_SECONDS * MS_PER_SECOND;
/** The push `data.type` of an alert; backend ALERT_DATA_TYPE. */
export const ALERT_MESSAGE_TYPE = 'alert';
/** Push data keys naming the alert and its target; backend ALERT_DATA_ALERT_ID / _DEVICE_ID. */
export const ALERT_DATA_ALERT_ID = 'alert_id';
export const ALERT_DATA_DEVICE_ID = 'device_id';
/** Lets the user grant Do Not Disturb access (Android 6+). */
export const ANDROID_DND_ACCESS_SETTINGS =
  'android.settings.NOTIFICATION_POLICY_ACCESS_SETTINGS';

// --- WiFi discovery ---------------------------------------------------------
/** Per-address probe timeout; a LAN device answers in milliseconds or not at all. */
export const SWEEP_TIMEOUT_MS = 900;

/** Probes in flight; all 254 at once makes the OS refuse sockets. */
export const SWEEP_CONCURRENCY = 24;

/** `.0` is the network and `.255` the broadcast. */
export const SWEEP_LAST_HOST = 254;

/** What the sweep probes: TVs, printers and routers serve something on 80. */
export const SWEEP_PORT = 80;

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

/**
 * How long each service type is browsed. The native module runs one browse
 * at a time, so the types take turns (R-006); a responder answers a query
 * within about a second.
 */
export const MDNS_PER_TYPE_MS = 1_500;

/** The whole mDNS window: every type, one after another. */
export const MDNS_TIMEOUT_MS = MDNS_PER_TYPE_MS * MDNS_SERVICE_TYPES.length;
