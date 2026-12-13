/**
 * Network membership (D10): the admin's members, with Remove, and the
 * networks this user joined, with Leave. Leaving takes this phone off that
 * network, so it registers afresh afterwards.
 */

import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';

import * as networkService from '@services/network';
import type {Member, Membership} from '@/types/network';

import {useDevices} from './useDevices';
import {useReportApiErrors} from './useErrors';
import {useRegistration} from './useRegistration';
import {getLogger} from '@utils/logger';

const logger = getLogger('use-members');

export interface UseMembersResult {
  /** Members of the network this user administers. */
  members: Member[];
  /** Networks this user was invited into. */
  memberships: Membership[];
  isLoading: boolean;
  refresh: () => Promise<void>;
  /** True when the member was removed; failures go to the banner. */
  removeMember: (userId: string) => Promise<boolean>;
  /** True when the user left; failures go to the banner. */
  leave: (wifiId: string) => Promise<boolean>;
}

interface MembershipLists {
  members: Member[];
  setMembers: Dispatch<SetStateAction<Member[]>>;
  memberships: Membership[];
  setMemberships: Dispatch<SetStateAction<Membership[]>>;
  isLoading: boolean;
  refresh: () => Promise<void>;
}

/** Both lists, loaded together on mount. */
function useMembershipLists(report: (error: unknown) => void): MembershipLists {
  const [members, setMembers] = useState<Member[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [isLoading, setLoading] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const [ownMembers, joined] = await Promise.all([
        networkService.listMembers(),
        networkService.listMemberships(),
      ]);
      setMembers(ownMembers);
      setMemberships(joined);
    } catch (error) {
      report(error);
    } finally {
      setLoading(false);
    }
  }, [report]);

  useEffect(() => {
    refresh().catch(error => logger.error('Could not load members', error));
  }, [refresh]);

  return {members, setMembers, memberships, setMemberships, isLoading, refresh};
}

export function useMembers(): UseMembersResult {
  const report = useReportApiErrors();
  const {refresh: refreshDevices} = useDevices();
  const {reregister} = useRegistration();
  const lists = useMembershipLists(report);
  const {setMembers, setMemberships} = lists;

  /** Run an API call; false, with the error in the banner, if it fails. */
  const attempt = useCallback(
    async (call: () => Promise<void>): Promise<boolean> => {
      try {
        await call();
        return true;
      } catch (error) {
        report(error);
        return false;
      }
    },
    [report],
  );

  const removeMember = useCallback(
    async (userId: string): Promise<boolean> => {
      if (!(await attempt(() => networkService.removeMember(userId)))) {
        return false;
      }
      setMembers(current => current.filter(item => item.user_id !== userId));
      // Their devices left the list with them.
      await refreshDevices();
      return true;
    },
    [attempt, refreshDevices, setMembers],
  );

  const leave = useCallback(
    async (wifiId: string): Promise<boolean> => {
      if (!(await attempt(() => networkService.leaveNetwork(wifiId)))) {
        return false;
      }
      setMemberships(current =>
        current.filter(item => item.wifi_id !== wifiId),
      );
      // This phone's row went with the membership.
      await reregister();
      return true;
    },
    [attempt, reregister, setMemberships],
  );

  const {members, memberships, isLoading, refresh} = lists;
  return {members, memberships, isLoading, refresh, removeMember, leave};
}
