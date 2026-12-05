/**
 * What this install has agreed to before anything leaves the phone (D11,
 * PLAY-005): the terms while signed out (a signed-in account's acceptance is
 * held by the server), and the answer to the location disclosure (PLAY-006).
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
  acceptTerms: () => Promise<void>;
  locationDisclosure: DisclosureAnswer;
  /** "Continue": records the answer, then shows the system dialog. */
  acceptLocationDisclosure: () => Promise<LocationPermission>;
  declineLocationDisclosure: () => Promise<void>;
}

export const ConsentContext = createContext<ConsentContextValue | undefined>(
  undefined,
);

export function ConsentProvider({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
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

  const acceptTerms = useCallback(async (): Promise<void> => {
    await setItem(STORAGE_KEYS.TERMS_ACCEPTED_VERSION, TERMS_VERSION);
    setTermsVersion(TERMS_VERSION);
  }, []);

  const answer = useCallback(async (value: DisclosureAnswer): Promise<void> => {
    await setItem(STORAGE_KEYS.LOCATION_DISCLOSURE, value);
    setDisclosure(value);
  }, []);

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

  const value = useMemo(
    (): ConsentContextValue => ({
      isReady,
      hasAcceptedTerms: termsVersion === TERMS_VERSION,
      acceptTerms,
      locationDisclosure: disclosure,
      acceptLocationDisclosure,
      declineLocationDisclosure,
    }),
    [
      acceptLocationDisclosure,
      acceptTerms,
      declineLocationDisclosure,
      disclosure,
      isReady,
      termsVersion,
    ],
  );

  return (
    <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>
  );
}
