/** The location disclosure, once, before the first registration (PLAY-006). */

import React, {useState} from 'react';

import {LocationDisclosure, Screen, ScreenHeader} from '@components/index';
import {DISCLOSURE_STRINGS} from '@/constants/strings';
import {useConsent} from '@hooks/useConsent';

export function LocationDisclosureScreen(): React.JSX.Element {
  const {acceptLocationDisclosure, declineLocationDisclosure} = useConsent();
  const [isBusy, setBusy] = useState(false);

  const onContinue = (): void => {
    setBusy(true);
    acceptLocationDisclosure()
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };

  return (
    <Screen>
      <ScreenHeader title={DISCLOSURE_STRINGS.TITLE} />
      <LocationDisclosure
        onContinue={onContinue}
        onNotNow={() => {
          declineLocationDisclosure().catch(() => undefined);
        }}
        isBusy={isBusy}
      />
    </Screen>
  );
}
