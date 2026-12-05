/** Network invite API calls. Joining a network you do not administer needs one. */

import type {
  Invite,
  InviteCreated,
  JoinNetworkRequest,
  JoinNetworkResponse,
} from '@/types/network';
import {API_ROUTES} from '@utils/constants';

import {get, post, remove} from './api';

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

/** Redeem a code as the signed-in user; their devices then join that network. */
export async function joinNetwork(code: string): Promise<JoinNetworkResponse> {
  return post<JoinNetworkRequest, JoinNetworkResponse>(
    API_ROUTES.NETWORK_JOIN,
    {code: code.trim()},
  );
}
