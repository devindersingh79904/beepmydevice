/** Network membership: the admin's members, and the networks the caller joined. Errors go to the caller. */

import {useCallback, useEffect, useState} from 'react';

import * as networkService from '@/services/network.service';
import type {Member, Membership} from '@/types/models';

interface MembersState {
  members: Member[];
  memberships: Membership[];
  /** Resolves true once the member is removed; failures go to `onError`. */
  removeMember: (userId: string) => Promise<boolean>;
  /** Resolves true once the caller has left; failures go to `onError`. */
  leave: (wifiId: string) => Promise<boolean>;
}

/** @param onError - Receives every failure; pass `useApiErrors().capture`. */
export function useMembers(onError: (error: unknown) => void): MembersState {
  const [members, setMembers] = useState<Member[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);

  useEffect(() => {
    networkService.listMembers().then(setMembers, onError);
    networkService.listMemberships().then(setMemberships, onError);
  }, [onError]);

  const attempt = useCallback(
    async (call: () => Promise<void>): Promise<boolean> => {
      try {
        await call();
        return true;
      } catch (error) {
        onError(error);
        return false;
      }
    },
    [onError],
  );

  const removeMember = useCallback(
    async (userId: string): Promise<boolean> => {
      const done = await attempt(() => networkService.removeMember(userId));
      if (done) {
        setMembers(current => current.filter(member => member.user_id !== userId));
      }
      return done;
    },
    [attempt],
  );

  const leave = useCallback(
    async (wifiId: string): Promise<boolean> => {
      const done = await attempt(() => networkService.leaveNetwork(wifiId));
      if (done) {
        setMemberships(current => current.filter(item => item.wifi_id !== wifiId));
      }
      return done;
    },
    [attempt],
  );

  return {members, memberships, removeMember, leave};
}
