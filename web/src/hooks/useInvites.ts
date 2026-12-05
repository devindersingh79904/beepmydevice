/** The admin's invites: issue, list, revoke. Errors are returned for the caller to render. */

import {useCallback, useEffect, useState} from 'react';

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

/** @param onError - Receives every failure; pass `useApiErrors().capture`. */
export function useInvites(onError: (error: unknown) => void): InvitesState {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [latest, setLatest] = useState<InviteCreated | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    networkService.listInvites().then(setInvites, onError);
  }, [onError]);

  const create = useCallback(async (): Promise<void> => {
    setCreating(true);
    try {
      const created = await networkService.createInvite();
      setLatest(created);
      setInvites(current => [created, ...current]);
    } catch (error) {
      onError(error);
    } finally {
      setCreating(false);
    }
  }, [onError]);

  const revoke = useCallback(
    async (inviteId: string): Promise<void> => {
      try {
        await networkService.revokeInvite(inviteId);
        setInvites(current => current.filter(invite => invite.invite_id !== inviteId));
        setLatest(current => (current?.invite_id === inviteId ? null : current));
      } catch (error) {
        onError(error);
      }
    },
    [onError],
  );

  return {invites, latest, creating, create, revoke};
}
