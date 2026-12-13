/**
 * Keeps this phone's two records of the terms in step, so nobody is shown them
 * twice (D11): the install's (a guest's, on the phone) and the signed-in
 * account's (on the server).
 *
 * - The account holds the current version and the install does not: the
 *   install records it too, so signing out and joining as a guest asks again
 *   for nothing (Sign up, then log out, then Join network).
 * - The install accepted the current version and the account has not: the
 *   server is told, without showing the terms a second time (Join network,
 *   then sign in to an account that accepted an older version). If that
 *   request fails the root shows the terms screen instead, once.
 */

import {useEffect, useRef, useState} from 'react';

import {TERMS_VERSION} from '@/constants/legal';
import {getLogger} from '@utils/logger';

import {useAuth} from './useAuth';
import {useConsent} from './useConsent';

const logger = getLogger('use-terms-sync');

export interface UseTermsSyncResult {
  /** True while the server is being told; show nothing rather than the terms. */
  isSyncing: boolean;
}

/** Install acceptance from an account that holds the current version. */
function useRecordOnInstall(accountAccepted: boolean): void {
  const {isReady, hasAcceptedTerms, acceptTerms} = useConsent();
  const isOwed = accountAccepted && isReady && !hasAcceptedTerms;
  const isRecording = useRef(false);

  useEffect(() => {
    if (!isOwed || isRecording.current) {
      return;
    }
    isRecording.current = true;
    acceptTerms()
      .catch(error => logger.error('Could not record the terms', error))
      .finally(() => {
        isRecording.current = false;
      });
  }, [isOwed, acceptTerms]);
}

/**
 * Server acceptance from an install that holds the current version.
 *
 * `triedFor` is the account the last request was for, so a failure falls back
 * to the terms screen instead of looping. It is the account the request was
 * *sent* for, and the effect re-runs when it settles: if the account changed
 * while a request was out, the new account is sent its own, rather than the
 * splash waiting on a request nobody will make. Signing out clears it, so the
 * same account signing in again is tried again.
 */
function useRecordOnServer(
  owesServer: boolean,
  userId: string | null,
): boolean {
  const {acceptTerms} = useAuth();
  const [triedFor, setTriedFor] = useState<string | null>(null);
  const isSending = useRef(false);
  const isSyncing = owesServer && triedFor !== userId;

  useEffect(() => {
    if (userId === null) {
      setTriedFor(null);
    }
  }, [userId]);

  useEffect(() => {
    if (!isSyncing || isSending.current) {
      return;
    }
    isSending.current = true;
    const sentFor = userId;
    acceptTerms()
      .catch(error => logger.error('Could not record the terms', error))
      .finally(() => {
        isSending.current = false;
        setTriedFor(sentFor);
      });
    // triedFor: settling a request for an account that has since changed must
    // start the request for the current one.
  }, [isSyncing, acceptTerms, userId, triedFor]);

  return isSyncing;
}

export function useTermsSync(): UseTermsSyncResult {
  const {isAuthenticated, user} = useAuth();
  const {hasAcceptedTerms} = useConsent();
  const accountAccepted =
    isAuthenticated && user?.terms_version === TERMS_VERSION;
  const owesServer = isAuthenticated && !accountAccepted && hasAcceptedTerms;

  useRecordOnInstall(accountAccepted);
  const isSyncing = useRecordOnServer(owesServer, user?.user_id ?? null);
  return {isSyncing};
}
