/**
 * Types for devices, their status and alerts. Mirrored in
 * web/src/types/models.ts: the enum unions must hold the same values
 * (guarded by __tests__/utils.test.ts, QUAL-029).
 */

import type {WS_EVENTS} from '@utils/constants';

/** Mirrors `DeviceType` in the backend constants. */
export type DeviceType = 'ios' | 'android' | 'windows' | 'macos';

/** `UNKNOWN`: reported a different WiFi MAC, so it must not be alertable. */
export type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'UNKNOWN';

/** An alert's overall status. RECEIVED once any target acknowledged it. */
export type AlertStatus = 'SENT' | 'RECEIVED' | 'FAILED';

/**
 * One target's outcome (FEAT-004/005). PENDING: written before the push.
 * SUPPRESSED: its owner turned notifications off (ALERT_006), so nothing was
 * sent -- not a failure. Mirrors the backend's delivery status.
 */
export type DeliveryStatus =
  'PENDING' | 'SENT' | 'RECEIVED' | 'FAILED' | 'SUPPRESSED';

export interface Device {
  device_id: string;
  device_name: string | null;
  device_type: DeviceType;
  device_os_version: string | null;
  battery_level: number | null;
  status: DeviceStatus;
  last_heartbeat: string | null;
  created_at: string;
  /** Registered without an account: receives alerts, cannot send them. */
  is_guest: boolean;
}

export interface DeviceRegisterRequest {
  /**
   * Never empty and at most DEVICE_NAME_MAX_LENGTH (DB-014): the app always
   * names the phone, falling back to its model, so a registered row has a
   * name even where the column allows null (older rows, the response type).
   */
  device_name: string;
  device_type: DeviceType;
  device_os_version?: string;
  push_token: string;
  wifi_mac: string;
  /** The SSID this phone reports; never the network's own name. */
  network_name?: string;
  /** Survives reinstalls, unlike the push token; the backend matches on it. */
  install_id?: string;
  /** Needed to join a network this phone has no row in, and always for a new guest. */
  invite_code?: string;
  /** "Use this WiFi as my network": the only way to a network other than the phone's own. */
  new_network?: boolean;
  /** TERMS_VERSION; required of a guest, which has no account to hold it. */
  terms_version?: string;
}

/**
 * `device_token` is set only for a guest and authorises just its heartbeat;
 * an owned device uses the user JWT.
 */
export interface DeviceRegisterResponse {
  device_id: string;
  is_guest: boolean;
  device_token: string | null;
  /**
   * The network joined, so the app can say where it now rings: its label, the
   * admin's name for it, else its SSID.
   */
  network_name: string | null;
  status: DeviceStatus;
  /**
   * The oldest app version the API still serves (semver, PLAY-045). Absent
   * from an API that predates it, which means "any version".
   */
  min_app_version?: string | null;
  /**
   * Whether the caller administers the network this phone is now on: the one
   * case in which a scan is accepted (FE-014). Absent from an older API.
   */
  is_network_admin?: boolean;
}

export interface HeartbeatRequest {
  battery_level: number | null;
  wifi_mac: string;
}

export interface SendAlertRequest {
  /** Empty targets every device on the sender network. */
  device_ids: string[];
}

/** One target's outcome in the POST /alerts/send response. */
export interface AlertDeliveryStatus {
  device_id: string;
  device_name: string | null;
  status: DeliveryStatus;
  error_code: string | null;
}

export interface SendAlertResponse {
  alert_id: string;
  /** SENT when any push was accepted, else FAILED. Absent from an older API. */
  status?: AlertStatus;
  delivery_status: AlertDeliveryStatus[];
}

/** One target's record in alert history. */
export interface AlertDelivery {
  device_id: string;
  status: DeliveryStatus;
  error_code: string | null;
  received_at: string | null;
}

export interface AlertLog {
  alert_id: string;
  target_devices: string[];
  status: AlertStatus;
  created_at: string;
  /**
   * Per target; empty for alerts sent before these were recorded, absent from
   * an older API. A device's own outcome is its entry here, not `status`.
   */
  deliveries?: AlertDelivery[];
}

/** What sending an alert came to, for the toast. */
export type AlertOutcome = 'sent' | 'suppressed' | 'failed';

export type WsEventType = (typeof WS_EVENTS)[keyof typeof WS_EVENTS];

/** One /ws/status frame. Null fields mean "unchanged" (or "not about one device"). */
export interface DeviceStatusUpdate {
  type: WsEventType;
  device_id: string | null;
  status: DeviceStatus | null;
  battery: number | null;
  /** Null when the frame carried none: the last heartbeat is kept. */
  timestamp: string | null;
}

/**
 * How a discovered device was seen. Mirrors `DiscoverySource` in the backend
 * constants (DB-014): MDNS names are self-reported; SWEEP means only that it
 * answered on a port.
 */
export type DiscoverySource = 'MDNS' | 'SWEEP';

/** Seen on the WiFi but not a `Device`: no app, never alertable. */
export interface DiscoveredDevice {
  discovered_id: string;
  ip_address: string;
  device_name: string | null;
  device_type: string | null;
  discovered_via: DiscoverySource;
  first_seen: string;
  last_seen: string;
}

/** Body of POST /devices/scan. */
export interface ScanSubmission {
  wifi_mac: string;
  devices: {
    ip_address: string;
    device_name: string | null;
    device_type: string | null;
    discovered_via: DiscoverySource;
  }[];
}

/** Reply to POST /devices/scan. */
export interface ScanSubmissionResponse {
  recorded: number;
}
