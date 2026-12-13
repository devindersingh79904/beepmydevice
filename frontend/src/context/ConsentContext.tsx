/**
 * What this install has agreed to before anything leaves the phone (D11,
 * PLAY-005): the terms while signed out (a signed-in account's acceptance is
 * held by the server), and the answer to the location disclosure (PLAY-006).
 *
 * Terms are accepted once, where they are first needed: on Sign up for an
 * account, on Join network for a guest. There is no launch gate; an install
 * that has accepted nothing simply sends nothing. Only an install that accepted
 * an older version (a guest) is asked again, by the root navigator, and it may
 * put that off to sign in instead (`deferTerms`): an account's acceptance is
 * then asked for, at most once, after sign-in (`useTermsSync`).
 */

import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import {TERMS_VERSION} from '@/constants/legal';
import * as deviceService from '@services/device';
import type {LocationPermission} from '@services/device';
import {STORAGE_KEYS} from '@utils/constants';
import {getLogger} from '@utils/logger';
import {getItem, setItem} from '@utils/storage';

const logger = getLogger('consent-context');

export type DisclosureAnswer = 'unanswered' | 'accepted' | 'declined';

export interface ConsentContextValue {
  /** False until the stored answers have been read. */
  isReady: boolean;
  /** This install accepted the current terms (the signed-out, guest record). */
  hasAcceptedTerms: boolean;
  /** This install accepted an earlier version: a guest owes the update. */
  hasStaleTerms: boolean;
  acceptTerms: () => Promise<void>;
  /**
   * "Sign in instead" on the update screen. Held in memory only: the install
   * still owes the update, collects nothing while signed out, and is asked
   * again on the next launch.
   */
  isTermsDeferred: boolean;
  deferTerms: () => void;
  locationDisclosure: DisclosureAnswer;
  /** "Continue": records the answer, then shows the system dialog. */
  acceptLocationDisclosure: () => Promise<LocationPermission>;
  declineLocationDisclosure: () => Promise<void>;
}

export const ConsentContext = createContext<ConsentContextValue | undefined>(
  undefined,
);

interface StoredConsent {
  isReady: boolean;
  termsVersion: string | null;
  setTermsVersion: (version: string) => void;
  disclosure: DisclosureAnswer;
  setDisclosure: (answer: DisclosureAnswer) => void;
}

/** The stored answers, read once on mount; isReady flips even if reading fails. */
function useStoredConsent(): StoredConsent {
  const [isReady, setReady] = useState(false);
  const [termsVersion, setTermsVersion] = useState<string | null>(null);
  const [disclosure, setDisclosure] = useState<DisclosureAnswer>('unanswered');

  useEffect(() => {
    const restore = async (): Promise<void> => {
      const [storedTerms, storedDisclosure] = await Promise.all([
        getItem<string>(STORAGE_KEYS.TERMS_ACCEPTED_VERSION),
        getItem<DisclosureAnswer>(STORAGE_KEYS.LOCATION_DISCLOSURE),
      ]);
      setTermsVersion(storedTerms);
      setDisclosure(storedDisclosure ?? 'unanswered');
    };
    restore()
      .catch(error => logger.error('Could not read consent', error))
      .finally(() => setReady(true));
  }, []);

  return {isReady, termsVersion, setTermsVersion, disclosure, setDisclosure};
}

type DisclosureActions = Pick<
  ConsentContextValue,
  'acceptLocationDisclosure' | 'declineLocationDisclosure'
>;

/** Records the answer to the location disclosure, then applies it. */
function useDisclosureAnswers(
  setDisclosure: (answer: DisclosureAnswer) => void,
): DisclosureActions {
  const answer = useCallback(
    async (value: DisclosureAnswer): Promise<void> => {
      await setItem(STORAGE_KEYS.LOCATION_DISCLOSURE, value);
      setDisclosure(value);
    },
    [setDisclosure],
  );

  const acceptLocationDisclosure =
    useCallback(async (): Promise<LocationPermission> => {
      const permission = await deviceService.requestLocationPermission();
      await answer('accepted');
      return permission;
    }, [answer]);

  const declineLocationDisclosure = useCallback(
    (): Promise<void> => answer('declined'),
    [answer],
  );

  return {acceptLocationDisclosure, declineLocationDisclosure};
}

export function ConsentProvider({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
  const {isReady, termsVersion, setTermsVersion, disclosure, setDisclosure} =
    useStoredConsent();
  const [isTermsDeferred, setTermsDeferred] = useState(false);

  const acceptTerms = useCallback(async (): Promise<void> => {
    await setItem(STORAGE_KEYS.TERMS_ACCEPTED_VERSION, TERMS_VERSION);
    setTermsVersion(TERMS_VERSION);
  }, [setTermsVersion]);

  const deferTerms = useCallback((): void => setTermsDeferred(true), []);

  const {acceptLocationDisclosure, declineLocationDisclosure} =
    useDisclosureAnswers(setDisclosure);

  const value = useMemo(
    (): ConsentContextValue => ({
      isReady,
      hasAcceptedTerms: termsVersion === TERMS_VERSION,
      hasStaleTerms: termsVersion !== null && termsVersion !== TERMS_VERSION,
      acceptTerms,
      isTermsDeferred,
      deferTerms,
      locationDisclosure: disclosure,
      acceptLocationDisclosure,
      declineLocationDisclosure,
    }),
    [
      acceptLocationDisclosure,
      acceptTerms,
      declineLocationDisclosure,
      deferTerms,
      disclosure,
      isReady,
      isTermsDeferred,
      termsVersion,
    ],
  );

  return (
    <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>
  );
}
