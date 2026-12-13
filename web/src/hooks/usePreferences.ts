/** Notification preferences: read once per screen that needs them, saved field by field. */

import {useCallback} from 'react';

import {useResource} from '@/hooks/useResource';
import * as authService from '@/services/auth.service';
import type {NotificationPreferences, NotificationPreferencesUpdate} from '@/types/models';
import {getLogger} from '@/utils/logger';

const logger = getLogger('preferences');

export interface PreferencesState {
  /** Null until loaded, and after a failed load: bound controls stay disabled. */
  preferences: NotificationPreferences | null;
  /** Saves `patch` and keeps what the server echoed back. Throws the API's errors. */
  save: (patch: NotificationPreferencesUpdate) => Promise<void>;
}

function reportLoadFailure(error: unknown): void {
  logger.warn('Notification preferences did not load; their controls stay disabled', {
    error: String(error),
  });
}

export function usePreferences(): PreferencesState {
  const {data: preferences, setData} = useResource<NotificationPreferences | null>(
    authService.getPreferences,
    null,
    reportLoadFailure,
  );

  const save = useCallback(
    async (patch: NotificationPreferencesUpdate): Promise<void> => {
      setData(await authService.updatePreferences(patch));
    },
    [setData],
  );

  return {preferences, save};
}
