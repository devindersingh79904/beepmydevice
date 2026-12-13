/**
 * Network invite and member API calls. Joining a network you do not
 * administer needs an invite; this phone redeems one by registering with it.
 */

import type {
  Invite,
  InviteCreated,
  Member,
  Membership,
  NetworkRecord,
  NetworkRenameRequest,
} from '@/types/network';
import {API_ROUTES} from '@utils/constants';

import {get, patch, post, remove} from './api';

/** Issue a single-use code for the caller's network; it is shown only now. */
export async function createInvite(): Promise<InviteCreated> {
  return post<Record<string, never>, InviteCreated>(
    API_ROUTES.NETWORK_INVITES,
    {},
  );
}

export async function listInvites(): Promise<Invite[]> {
  return get<Invite[]>(API_ROUTES.NETWORK_INVITES);
}

export async function revokeInvite(inviteId: string): Promise<void> {
  await remove(API_ROUTES.NETWORK_INVITE_DETAIL(inviteId));
}

/** Members of the caller's network; empty when they administer none. */
export async function listMembers(): Promise<Member[]> {
  return get<Member[]>(API_ROUTES.NETWORK_MEMBERS);
}

/** Remove a member, and their devices, from the caller's network. */
export async function removeMember(userId: string): Promise<void> {
  await remove(API_ROUTES.NETWORK_MEMBER_DETAIL(userId));
}

/** Networks the signed-in user was invited into, newest first. */
export async function listMemberships(): Promise<Membership[]> {
  return get<Membership[]>(API_ROUTES.NETWORK_MEMBERSHIPS);
}

/** Leave a network; the user's devices there are removed with them. */
export async function leaveNetwork(wifiId: string): Promise<void> {
  await remove(API_ROUTES.NETWORK_MEMBERSHIP_DETAIL(wifiId));
}

/** The caller's current network: name, SSID, BSSIDs, members (FEAT-009). */
export async function getCurrentNetwork(): Promise<NetworkRecord> {
  return get<NetworkRecord>(API_ROUTES.NETWORK_CURRENT);
}

/** Rename the caller's network; refused (NETWORK_003) unless they administer it. */
export async function renameNetwork(name: string): Promise<NetworkRecord> {
  return patch<NetworkRenameRequest, NetworkRecord>(API_ROUTES.NETWORK_CURRENT, {
    name,
  });
}
