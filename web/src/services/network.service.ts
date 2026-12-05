/** Network invites. Joining a network you do not administer takes one; a WiFi BSSID alone never does. */

import type {Invite, InviteCreated, JoinedNetwork} from '@/types/models';
import {API_ROUTES} from '@/utils/constants';
import {del, get, post} from '@/utils/api-client';

/** Issue a single-use code for the caller's network. It is shown only in this response. */
export async function createInvite(): Promise<InviteCreated> {
  return post<InviteCreated>(API_ROUTES.NETWORK_INVITES);
}

/** The caller's open invites, newest first, without their codes. */
export async function listInvites(): Promise<Invite[]> {
  return get<Invite[]>(API_ROUTES.NETWORK_INVITES);
}

export async function revokeInvite(inviteId: string): Promise<void> {
  await del<Record<string, never>>(API_ROUTES.NETWORK_INVITE_DETAIL(inviteId));
}

/** Redeem a code as the signed-in user; their phones then join that network. */
export async function joinNetwork(code: string): Promise<JoinedNetwork> {
  return post<JoinedNetwork>(API_ROUTES.NETWORK_JOIN, {code: code.trim()});
}

/** Letters and digits only, uppercased, as the server compares codes. */
export function normalizeInviteCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
