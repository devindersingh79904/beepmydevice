/** One send from the alert dialog: the request, its busy state and its result (QUAL-018). */

import {useCallback, useState} from 'react';

import {useAsyncAction} from '@/hooks/useAsyncAction';
import * as alertService from '@/services/alert.service';
import type {SendAlertResult} from '@/types/models';

interface SendAlertState {
  sending: boolean;
  /** The server's answer to the last successful send; null until then. */
  result: SendAlertResult | null;
  /** An empty list is the whole network. Resolves true once answered; failures go to `onError`. */
  send: (deviceIds: string[]) => Promise<boolean>;
}

export function useSendAlert(onError: (error: unknown) => void): SendAlertState {
  const {busy, run} = useAsyncAction(onError);
  const [result, setResult] = useState<SendAlertResult | null>(null);

  const send = useCallback(
    (deviceIds: string[]) => run(async () => setResult(await alertService.sendAlert(deviceIds))),
    [run],
  );

  return {sending: busy, result, send};
}
