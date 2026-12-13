/** The admin's side of invites: issue a code, list the open ones, revoke. */

import {useCallback, useEffect, useState} from 'react';

import * as networkService from '@services/network';
import type {Invite, InviteCreated} from '@/types/network';

import {useAsyncAction} from './useAsyncAction';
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
  const loading = useAsyncAction(report);
  const creating = useAsyncAction(report);
  const revoking = useAsyncAction(report);
  const {run: runLoad} = loading;
  const {run: runCreate} = creating;
  const {run: runRevoke} = revoking;

  const refresh = useCallback(async (): Promise<void> => {
    await runLoad(async () => setInvites(await networkService.listInvites()));
  }, [runLoad]);

  const create = useCallback(async (): Promise<void> => {
    await runCreate(async () => {
      const created = await networkService.createInvite();
      setLatest(created);
      setInvites(current => [created, ...current]);
    });
  }, [runCreate]);

  const revoke = useCallback(
    async (inviteId: string): Promise<void> => {
      await runRevoke(async () => {
        await networkService.revokeInvite(inviteId);
        setInvites(current =>
          current.filter(invite => invite.invite_id !== inviteId),
        );
        setLatest(current =>
          current?.invite_id === inviteId ? null : current,
        );
      });
    },
    [runRevoke],
  );

  useEffect(() => {
    refresh().catch(error => logger.error('Could not load invites', error));
  }, [refresh]);

  return {
    invites,
    latest,
    isLoading: loading.isBusy,
    isCreating: creating.isBusy,
    refresh,
    create,
    revoke,
  };
}
