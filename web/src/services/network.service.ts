/**
 * Network invites and members. Joining a network you do not administer takes
 * an invite; a WiFi BSSID alone never does.
 */

import type {
  Invite,
  InviteCreated,
  JoinedNetwork,
  Member,
  Membership,
  NetworkRecord,
} from '@/types/models';
import {API_ROUTES} from '@/utils/constants';
import {del, get, patch, post} from '@/utils/api-client';

/** The caller's current network (FEAT-009). */
export async function getCurrentNetwork(): Promise<NetworkRecord> {
  return get<NetworkRecord>(API_ROUTES.NETWORK_CURRENT);
}

/**
 * Rename the caller's network. Admin only: a member gets a 403 `NETWORK_*`,
 * and a name outside 1..`NETWORK_NAME_MAX_LENGTH` characters a `VAL_*` on
 * `name`. The caller refetches the record rather than trusting the reply's shape.
 */
export async function renameNetwork(name: string): Promise<void> {
  await patch<unknown>(API_ROUTES.NETWORK_CURRENT, {name: name.trim()});
}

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

/**
 * Redeem a code as the signed-in user, who becomes a member. Their phones in
 * the network the app made for them move in now; any phone they sign in to
 * later joins it too.
 */
export async function joinNetwork(code: string): Promise<JoinedNetwork> {
  return post<JoinedNetwork>(API_ROUTES.NETWORK_JOIN, {code: code.trim()});
}

/** Members of the caller's network; empty when they administer none. */
export async function listMembers(): Promise<Member[]> {
  return get<Member[]>(API_ROUTES.NETWORK_MEMBERS);
}

/** Remove a member, and their devices, from the caller's network. */
export async function removeMember(userId: string): Promise<void> {
  await del<Record<string, unknown>>(API_ROUTES.NETWORK_MEMBER_DETAIL(userId));
}

/** Networks the caller was invited into, newest first. */
export async function listMemberships(): Promise<Membership[]> {
  return get<Membership[]>(API_ROUTES.NETWORK_MEMBERSHIPS);
}

/** Leave a network; the caller's devices there are removed with them. */
export async function leaveNetwork(wifiId: string): Promise<void> {
  await del<Record<string, unknown>>(API_ROUTES.NETWORK_MEMBERSHIP_DETAIL(wifiId));
}
