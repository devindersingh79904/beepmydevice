/** Notification preferences, read once per screen that needs them. */

import {useCallback, useEffect, useState} from 'react';

import * as authService from '@/services/auth.service';
import type {NotificationPreferences} from '@/types/models';

interface PreferencesState {
  preferences: NotificationPreferences | null;
  /** Replace the local copy with what the server echoed back. */
  setPreferences: (next: NotificationPreferences) => void;
}

export function usePreferences(enabled: boolean = true): PreferencesState {
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const value = await authService.getPreferences();
        if (!cancelled) {
          setPreferences(value);
        }
      } catch {
        // Left null, so bound controls stay disabled.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const replace = useCallback((next: NotificationPreferences) => setPreferences(next), []);

  return {preferences, setPreferences: replace};
}
