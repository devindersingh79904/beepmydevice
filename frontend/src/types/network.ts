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
  network_name: string | null;
  joined_at: string;
}
