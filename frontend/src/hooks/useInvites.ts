/** The admin's side of invites: issue a code, list the open ones, revoke. */

import {useCallback, useEffect, useState} from 'react';

import * as networkService from '@services/network';
import type {Invite, InviteCreated} from '@/types/network';

import {useReportApiErrors} from './useErrors';
import {getLogger} from '@utils/logger';

const logger = getLogger('use-invites');

export interface UseInvitesResult {
  invites: Invite[];
  /** The code just issued; it cannot be fetched again once dismissed. */
  latest: InviteCreated | null;
  isLoading: boolean;
  isCreating: boolean;
  refresh: () => Promise<void>;
  create: () => Promise<void>;
  revoke: (inviteId: string) => Promise<void>;
}

export function useInvites(): UseInvitesResult {
  const report = useReportApiErrors();
  const [invites, setInvites] = useState<Invite[]>([]);
  const [latest, setLatest] = useState<InviteCreated | null>(null);
  const [isLoading, setLoading] = useState(false);
  const [isCreating, setCreating] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      setInvites(await networkService.listInvites());
    } catch (error) {
      report(error);
    } finally {
      setLoading(false);
    }
  }, [report]);

  const create = useCallback(async (): Promise<void> => {
    setCreating(true);
    try {
      const created = await networkService.createInvite();
      setLatest(created);
      setInvites(current => [created, ...current]);
    } catch (error) {
      report(error);
    } finally {
      setCreating(false);
    }
  }, [report]);

  const revoke = useCallback(
    async (inviteId: string): Promise<void> => {
      try {
        await networkService.revokeInvite(inviteId);
        setInvites(current =>
          current.filter(invite => invite.invite_id !== inviteId),
        );
        setLatest(current =>
          current?.invite_id === inviteId ? null : current,
        );
      } catch (error) {
        report(error);
      }
    },
    [report],
  );

  useEffect(() => {
    refresh().catch(error => logger.error('Could not load invites', error));
  }, [refresh]);

  return {invites, latest, isLoading, isCreating, refresh, create, revoke};
}
