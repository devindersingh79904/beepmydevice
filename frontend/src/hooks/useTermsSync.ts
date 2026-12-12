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

/** Server acceptance from an install that holds the current version. */
function useRecordOnServer(owesServer: boolean, userId: string | null): boolean {
  const {acceptTerms} = useAuth();
  // The account last tried, so a failure falls back to the screen, not a loop.
  const [triedFor, setTriedFor] = useState<string | null>(null);
  const isSending = useRef(false);
  const isSyncing = owesServer && triedFor !== userId;

  useEffect(() => {
    if (!isSyncing || isSending.current) {
      return;
    }
    isSending.current = true;
    acceptTerms()
      .catch(error => logger.error('Could not record the terms', error))
      .finally(() => {
        isSending.current = false;
        setTriedFor(userId);
      });
  }, [isSyncing, acceptTerms, userId]);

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
