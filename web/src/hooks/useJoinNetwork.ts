/** Redeeming an invite code from Settings › Invites (QUAL-018). */

import {useCallback, useState} from 'react';

import {useAsyncAction} from '@/hooks/useAsyncAction';
import * as networkService from '@/services/network.service';
import type {JoinedNetwork} from '@/types/models';

interface JoinNetworkState {
  busy: boolean;
  /** The network the last successful join admitted the caller to. */
  joined: JoinedNetwork | null;
  /** Resolves true once joined; failures go to `onError`. */
  join: (code: string) => Promise<boolean>;
  /** Forgets the last join, when a new attempt starts. */
  reset: () => void;
}

export function useJoinNetwork(onError: (error: unknown) => void): JoinNetworkState {
  const {busy, run} = useAsyncAction(onError);
  const [joined, setJoined] = useState<JoinedNetwork | null>(null);

  const join = useCallback(
    (code: string) => run(async () => setJoined(await networkService.joinNetwork(code))),
    [run],
  );
  const reset = useCallback(() => setJoined(null), []);

  return {busy, joined, join, reset};
}
