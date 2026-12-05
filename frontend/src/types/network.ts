/** Network invites. Must match `backend/src/schemas/network.py`. */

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

export interface JoinNetworkRequest {
  code: string;
}

export interface JoinNetworkResponse {
  wifi_id: string;
  network_name: string | null;
}
