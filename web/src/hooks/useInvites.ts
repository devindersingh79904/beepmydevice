/** The admin's invites: issue, list, revoke. Errors go to the caller. */

import {useCallback, useState} from 'react';

import {useAsyncAction} from '@/hooks/useAsyncAction';
import {useResource} from '@/hooks/useResource';
import * as networkService from '@/services/network.service';
import type {Invite, InviteCreated} from '@/types/models';

interface InvitesState {
  invites: Invite[];
  /** The code just issued; it cannot be fetched again. */
  latest: InviteCreated | null;
  creating: boolean;
  create: () => Promise<void>;
  revoke: (inviteId: string) => Promise<void>;
}

const NO_INVITES: Invite[] = [];

/** @param onError - Receives every failure; pass `useApiErrors().capture`. */
export function useInvites(onError: (error: unknown) => void): InvitesState {
  const {data: invites, setData: setInvites} = useResource(
    networkService.listInvites,
    NO_INVITES,
    onError,
  );
  const [latest, setLatest] = useState<InviteCreated | null>(null);
  const {busy: creating, run} = useAsyncAction(onError);
  const {run: runRevoke} = useAsyncAction(onError);

  const create = useCallback(async (): Promise<void> => {
    await run(async () => {
      const created = await networkService.createInvite();
      setLatest(created);
      setInvites(current => [created, ...current]);
    });
  }, [run, setInvites]);

  const revoke = useCallback(
    async (inviteId: string): Promise<void> => {
      await runRevoke(async () => {
        await networkService.revokeInvite(inviteId);
        setInvites(current => current.filter(invite => invite.invite_id !== inviteId));
        setLatest(current => (current?.invite_id === inviteId ? null : current));
      });
    },
    [runRevoke, setInvites],
  );

  return {invites, latest, creating, create, revoke};
}
