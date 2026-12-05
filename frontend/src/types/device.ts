/** Types for devices, their status and alerts. */

import type {WS_EVENTS} from '@utils/constants';

/** Mirrors `DeviceType` in the backend constants. */
export type DeviceType = 'ios' | 'android' | 'windows' | 'macos';

/** `UNKNOWN`: reported a different WiFi MAC, so it must not be alertable. */
export type DeviceStatus = 'ONLINE' | 'OFFLINE' | 'UNKNOWN';

export type AlertStatus = 'SENT' | 'RECEIVED' | 'FAILED';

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
  device_name: string;
  device_type: DeviceType;
  device_os_version?: string;
  push_token: string;
  wifi_mac: string;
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
  /** The network joined, so the app can say where it now rings. */
  network_name: string | null;
  status: DeviceStatus;
}

export interface HeartbeatRequest {
  battery_level: number | null;
  wifi_mac: string;
}

export interface SendAlertRequest {
  /** Empty targets every device on the sender network. */
  device_ids: string[];
}

export interface AlertDeliveryStatus {
  device_id: string;
  device_name: string | null;
  status: AlertStatus;
  error_code: string | null;
}

export interface SendAlertResponse {
  alert_id: string;
  delivery_status: AlertDeliveryStatus[];
}

export interface AlertLog {
  alert_id: string;
  target_devices: string[];
  status: AlertStatus;
  created_at: string;
}

export type WsEventType = (typeof WS_EVENTS)[keyof typeof WS_EVENTS];

/** One /ws/status frame. Null fields mean "unchanged" (or "not about one device"). */
export interface DeviceStatusUpdate {
  type: WsEventType;
  device_id: string | null;
  status: DeviceStatus | null;
  battery: number | null;
  timestamp: string;
}

/** Seen on the WiFi but not a `Device`: no app, never alertable. */
export interface DiscoveredDevice {
  discovered_id: string;
  ip_address: string;
  device_name: string | null;
  device_type: string | null;
  discovered_via: string;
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
    discovered_via: string;
  }[];
}

/** Reply to POST /devices/scan. */
export interface ScanSubmissionResponse {
  recorded: number;
}
