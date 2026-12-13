/** Network membership: the admin's members, and the networks the caller joined. Errors go to the caller. */

import {useCallback} from 'react';

import {useAsyncAction} from '@/hooks/useAsyncAction';
import {useReloadOn} from '@/hooks/useReloadOn';
import {useResource} from '@/hooks/useResource';
import * as networkService from '@/services/network.service';
import type {Member, Membership} from '@/types/models';

interface MembersState {
  members: Member[];
  memberships: Membership[];
  /** True while a removal or a leave is in flight. */
  busy: boolean;
  /** Resolves true once the member is removed; failures go to `onError`. */
  removeMember: (userId: string) => Promise<boolean>;
  /** Resolves true once the caller has left; failures go to `onError`. */
  leave: (wifiId: string) => Promise<boolean>;
}

const NO_MEMBERS: Member[] = [];
const NO_MEMBERSHIPS: Membership[] = [];

/**
 * @param onError - Receives every failure; pass `useApiErrors().capture`.
 * @param reloadKey - Both lists reload when it changes: pass the device
 *   context's `revision`, so being removed from a network shows here at once
 *   (BE-027).
 */
export function useMembers(onError: (error: unknown) => void, reloadKey: number = 0): MembersState {
  const members = useResource(networkService.listMembers, NO_MEMBERS, onError);
  const memberships = useResource(networkService.listMemberships, NO_MEMBERSHIPS, onError);
  const {reload: reloadMembers, setData: setMembers} = members;
  const {reload: reloadMemberships, setData: setMemberships} = memberships;

  const reloadBoth = useCallback(async (): Promise<void> => {
    await Promise.all([reloadMembers(), reloadMemberships()]);
  }, [reloadMembers, reloadMemberships]);
  useReloadOn(reloadKey, reloadBoth);

  const {busy, run} = useAsyncAction(onError);

  const removeMember = useCallback(
    async (userId: string): Promise<boolean> => {
      const done = await run(() => networkService.removeMember(userId));
      if (done) {
        setMembers(current => current.filter(member => member.user_id !== userId));
      }
      return done;
    },
    [run, setMembers],
  );

  const leave = useCallback(
    async (wifiId: string): Promise<boolean> => {
      const done = await run(() => networkService.leaveNetwork(wifiId));
      if (done) {
        setMemberships(current => current.filter(item => item.wifi_id !== wifiId));
      }
      return done;
    },
    [run, setMemberships],
  );

  return {members: members.data, memberships: memberships.data, busy, removeMember, leave};
}
