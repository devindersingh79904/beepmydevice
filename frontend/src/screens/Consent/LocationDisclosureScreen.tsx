/** The location disclosure, once, before the first registration (PLAY-006). */

import React, {useState} from 'react';

import {LocationDisclosure, Screen, ScreenHeader} from '@components/index';
import {DISCLOSURE_STRINGS} from '@/constants/strings';
import {useConsent} from '@hooks/useConsent';
import {useRunSafely} from '@hooks/useRunSafely';

export function LocationDisclosureScreen(): React.JSX.Element {
  const {acceptLocationDisclosure, declineLocationDisclosure} = useConsent();
  const [isBusy, setBusy] = useState(false);
  const runSafely = useRunSafely();

  const onContinue = (): void => {
    setBusy(true);
    runSafely(async () => {
      try {
        await acceptLocationDisclosure();
      } finally {
        setBusy(false);
      }
    });
  };

  return (
    <Screen>
      <ScreenHeader title={DISCLOSURE_STRINGS.TITLE} />
      <LocationDisclosure
        onContinue={onContinue}
        onNotNow={() => runSafely(declineLocationDisclosure)}
        isBusy={isBusy}
      />
    </Screen>
  );
}
