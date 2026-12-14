/** Domain objects as the API returns them, with the backend's field names. Mirrors `backend/src/schemas/`. */

import type {WS_EVENTS} from '@/utils/constants';

/** Matches `DeviceType` in the backend. */
export type DeviceType = 'ios' | 'android' | 'windows' | 'macos';

/** `UNKNOWN` means the device heartbeated from another WiFi network; it must not be alertable. */
export type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'UNKNOWN';

/**
 * Matches `AlertStatus` in the backend: worked out from the deliveries. SENT,
 * a provider accepted at least one push; RECEIVED, at least one target
 * acknowledged it; FAILED, no target was reached (including all suppressed).
 */
export type AlertStatus = 'SENT' | 'RECEIVED' | 'FAILED';

/**
 * Matches `DeliveryStatus` in the backend: one target's state within an alert.
 * SUPPRESSED means its owner turned notifications off (`ALERT_006`), so
 * nothing was sent; it is not a failure.
 */
export type DeliveryStatus = 'PENDING' | 'SENT' | 'RECEIVED' | 'FAILED' | 'SUPPRESSED';

export interface UserProfile {
  user_id: string;
  email: string;
  display_name: string | null;
}

/** Public view of a device. `status` is derived by the server; do not re-derive it here. */
export interface Device {
  device_id: string;
  device_name: string | null;
  device_type: DeviceType;
  device_os_version: string | null;
  battery_level: number | null;
  status: DeviceStatus;
  last_heartbeat: string | null;
  created_at: string;
  /** Derived server-side from `user_id IS NULL`, never stored. */
  is_guest: boolean;
}

/** One target's delivery within a logged alert (FEAT-005). */
export interface AlertDelivery {
  device_id: string;
  status: DeliveryStatus;
  error_code: string | null;
  /** When the device acknowledged it; null until RECEIVED. */
  received_at: string | null;
}

export interface AlertLog {
  alert_id: string;
  /** Device IDs; the API does not expand these to names. A removed device's ID stays. */
  target_devices: string[];
  status: AlertStatus;
  created_at: string;
  /**
   * Per target. Empty for alerts sent before per-target records existed, and a
   * removed device's goes with it. Absent from an API older than FEAT-005,
   * which production may still run (DEP-001).
   */
  deliveries?: AlertDelivery[];
}

/** Per-device outcome of one alert, returned by POST /alerts/send: SENT, FAILED or SUPPRESSED. */
export interface AlertDeliveryStatus {
  device_id: string;
  device_name: string | null;
  status: DeliveryStatus;
  error_code: string | null;
}

export interface SendAlertResult {
  alert_id: string;
  /**
   * The overall outcome. Absent from an API older than FEAT-005, which
   * production may still run (DEP-001): derive it from `delivery_status` then.
   */
  status?: AlertStatus;
  delivery_status: AlertDeliveryStatus[];
}

/** Returned by register, login and refresh. `token` is the short-lived access token. */
export interface AuthToken {
  user_id: string;
  token: string;
  token_type: string;
  expires_at: string;
  /** Renews `token` once at POST /auth/refresh, then is replaced (FEAT-003). */
  refresh_token: string;
  /** When the session ends if unused; each refresh pushes it out. */
  refresh_expires_at: string;
  /** The Terms version this user last accepted; null if never. */
  terms_version: string | null;
}

/** POST /auth/terms. */
export interface TermsAcceptance {
  terms_version: string;
  terms_accepted_at: string;
}

/** Notification settings as GET returns them: the columns are NOT NULL (DB-014). */
export interface NotificationPreferences {
  notifications_enabled: boolean;
  sound_enabled: boolean;
  vibration_enabled: boolean;
  /** Enforced on the phone via the Android notification channel the server picks. */
  alert_on_silent: boolean;
}

/** A PUT /auth/preferences body: omitted fields keep their stored value. */
export type NotificationPreferencesUpdate = Partial<NotificationPreferences>;

/** How a discovered device was found. Mirrors the backend's `discovered_via` values. */
export type DiscoverySource = 'MDNS' | 'SWEEP';

/** A frame from the status WebSocket, applied in memory rather than refetching. */
export type WsEventType = (typeof WS_EVENTS)[keyof typeof WS_EVENTS];

/** One /ws/status frame. `device_id` is null when the frame is about no one device. */
export interface DeviceStatusFrame {
  type: WsEventType;
  device_id: string | null;
  /** Null means "unchanged", not "cleared". */
  status: DeviceStatus | null;
  /** Named `battery` on this frame, not `battery_level`. Null means "unchanged". */
  battery: number | null;
  timestamp: string;
}

/** The signed-in account. There is no profile endpoint, so `email` is what the user typed at sign-in. */
export interface Session {
  user_id: string;
  email: string;
  /** When the session ends if unused (the refresh token's expiry); kept current by each refresh. */
  expires_at: string;
  /**
   * The Terms version accepted. Missing from sessions stored before it
   * existed, which the gate treats like a stale version.
   */
  terms_version?: string | null;
}

/**
 * Something seen on the WiFi with no app installed. Deliberately not a
 * `Device`: it can never be alerted. Only as fresh as the last phone scan.
 */
export interface DiscoveredDevice {
  discovered_id: string;
  ip_address: string;
  device_name: string | null;
  device_type: string | null;
  /** MDNS learned a name; SWEEP only learned that something answered. */
  discovered_via: DiscoverySource;
  first_seen: string;
  last_seen: string;
}

/** An open invite as its admin sees it; the code is never resent. Mirrors `schemas/network.py`. */
export interface Invite {
  invite_id: string;
  expires_at: string;
  created_at: string;
}

/** The one response carrying the code, formatted `ABCDE-FGHJK`. */
export interface InviteCreated extends Invite {
  code: string;
  /** The network's label: the admin's name for it, else its SSID. */
  network_name: string | null;
}

/** The network a redeemed invite admitted the caller to. */
export interface JoinedNetwork {
  wifi_id: string;
  /** The network's label: the admin's name for it, else its SSID. */
  network_name: string | null;
}

/** A member of the caller's network; removing them removes their devices. */
export interface Member {
  user_id: string;
  email: string;
  joined_at: string;
  device_count: number;
}

/**
 * The caller's current network (FEAT-009), as GET /networks/current returns it:
 * the network they administer, else the one they joined (D12). Mirrors
 * `NetworkResponse` in `backend/src/schemas/network.py`.
 */
export interface NetworkRecord {
  wifi_id: string;
  /** The admin's name for it; null until named. */
  name: string | null;
  /** The WiFi name a phone reported when registering; null if none did. */
  ssid: string | null;
  /** Every router MAC of the network: second band, mesh nodes. */
  bssids: string[];
  /** Only the admin may rename it or remove devices. */
  is_admin: boolean;
  member_count: number;
  created_at: string;
}

/** A network the caller was invited into. */
export interface Membership {
  wifi_id: string;
  /** The network's label: the admin's name for it, else its SSID. */
  network_name: string | null;
  joined_at: string;
}
