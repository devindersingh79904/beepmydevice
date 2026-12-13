/** Network invites and members. Must match `backend/src/schemas/network.py`. */

/** An open invite as its admin sees it in the list; the code is never resent. */
export interface Invite {
  invite_id: string;
  expires_at: string;
  created_at: string;
}

/** The one response that carries the code, formatted `ABCDE-FGHJK`. */
export interface InviteCreated extends Invite {
  code: string;
  /** The network's label: the admin's name for it, else its SSID. */
  network_name: string | null;
}

/** A member of the admin's network; removing them removes their devices. */
export interface Member {
  user_id: string;
  email: string;
  joined_at: string;
  device_count: number;
}

/** A network the signed-in user was invited into. */
export interface Membership {
  wifi_id: string;
  /** The network's label: the admin's name for it, else its SSID. */
  network_name: string | null;
  joined_at: string;
}

/**
 * The caller's current network (GET /networks/current, FEAT-009). `name` is
 * the admin's label, `ssid` what the router broadcasts; either may be null.
 * `bssids` lists every router identifier the network answers to (second band,
 * mesh nodes).
 */
export interface NetworkRecord {
  wifi_id: string;
  name: string | null;
  ssid: string | null;
  bssids: string[];
  is_admin: boolean;
  member_count: number;
  created_at: string;
}

/** Body of PATCH /networks/current: 1..NETWORK_NAME_MAX_LENGTH characters. */
export interface NetworkRenameRequest {
  name: string;
}
