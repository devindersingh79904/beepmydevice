/**
 * The "update the app" prompt (PLAY-045): shown when device registration says
 * this version is below the server's minimum. "Later" hides it for this run of
 * the app; the next launch asks again while the app is still too old.
 */

import {useCallback, useEffect, useState} from 'react';

import * as appVersion from '@services/appVersion';
import {getLogger} from '@utils/logger';

const logger = getLogger('use-update-prompt');

export interface UseUpdatePromptResult {
  isVisible: boolean;
  openStore: () => void;
  dismiss: () => void;
}

export function useUpdatePrompt(): UseUpdatePromptResult {
  const [isRequired, setRequired] = useState(appVersion.isUpdateRequired);
  const [isDismissed, setDismissed] = useState(false);

  useEffect(() => {
    setRequired(appVersion.isUpdateRequired());
    return appVersion.onUpdateRequiredChange(setRequired);
  }, []);

  const openStore = useCallback((): void => {
    appVersion
      .openStoreListing()
      .catch(error => logger.error('Could not open the store listing', error));
  }, []);

  const dismiss = useCallback((): void => setDismissed(true), []);

  return {isVisible: isRequired && !isDismissed, openStore, dismiss};
}
