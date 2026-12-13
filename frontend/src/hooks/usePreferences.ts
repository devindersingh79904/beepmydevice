/** Notification preferences, loaded from and written back to the server. */

import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import {ErrorContext} from '@context/ErrorContext';
import {isApiErrorArray} from '@services/api';
import * as authService from '@services/auth';
import type {
  NotificationPreferences,
  NotificationPreferencesUpdate,
} from '@/types/user';
import {getLogger} from '@utils/logger';

const logger = getLogger('use-preferences');

const DEFAULTS: NotificationPreferences = {
  notifications_enabled: true,
  sound_enabled: true,
  vibration_enabled: true,
  // Overriding the silent switch is opt-in.
  alert_on_silent: false,
};

/**
 * How a save ended. `saved` only once the server saved it, so a caller never
 * says "Saved" for a refusal (PLAY-024). `refused` means the API's errors are
 * already in the banner, so a caller adds nothing; `failed` means nothing was
 * shown yet, and the caller should say so. `superseded` means a later save of
 * the same key was made before this one ended, so its outcome is the one that
 * counts and the caller says nothing about this one.
 */
export type SaveOutcome = 'saved' | 'refused' | 'failed' | 'superseded';

type Key = keyof NotificationPreferences;

/** One counter per key, so quick taps on one toggle never stall another. */
type Sequence = Partial<Record<Key, number>>;

interface Sequences {
  latest: Sequence;
  confirmed: Sequence;
  settled: Sequence;
}

export interface UsePreferencesResult {
  preferences: NotificationPreferences;
  isLoading: boolean;
  /** Optimistic; reverted if the server refuses, whose errors go to the banner. */
  setPreference: (key: Key, value: boolean) => Promise<SaveOutcome>;
}

interface LoadedPreferences {
  preferences: NotificationPreferences;
  setPreferences: React.Dispatch<React.SetStateAction<NotificationPreferences>>;
  isLoading: boolean;
  /** What the server last confirmed, per key: the value a refusal reverts to. */
  saved: React.MutableRefObject<NotificationPreferences>;
}

/** The preferences on screen, loaded once from the server. */
function useLoadedPreferences(): LoadedPreferences {
  const [preferences, setPreferences] =
    useState<NotificationPreferences>(DEFAULTS);
  const [isLoading, setLoading] = useState(true);
  const saved = useRef<NotificationPreferences>(DEFAULTS);

  useEffect(() => {
    authService
      .getPreferences()
      .then(loaded => {
        saved.current = loaded;
        setPreferences(loaded);
      })
      .catch(error => logger.error('Could not load preferences', error))
      .finally(() => setLoading(false));
  }, []);

  return {preferences, setPreferences, isLoading, saved};
}

/**
 * After an older request of `key` succeeds out of order: if the newest has
 * already settled, the screen shows the revert value of its failure (a
 * success would have confirmed a newer sequence and left `saved` alone), so
 * show what the server now holds instead.
 */
function showConfirmedIfNewestSettled(
  key: Key,
  sequences: Sequences,
  saved: NotificationPreferences,
  setPreferences: LoadedPreferences['setPreferences'],
): void {
  if (sequences.settled[key] !== sequences.latest[key]) {
    return;
  }
  const confirmed = saved[key];
  setPreferences(current => ({...current, [key]: confirmed}));
}

export function usePreferences(): UsePreferencesResult {
  const errorContext = useContext(ErrorContext);
  const {preferences, setPreferences, isLoading, saved} =
    useLoadedPreferences();

  // The newest request per key, the newest one the server confirmed, and the
  // newest request whose outcome is already on screen.
  const sequences = useRef<Sequences>({latest: {}, confirmed: {}, settled: {}});

  /**
   * Every update is functional and touches only its own key: two quick toggles
   * of different keys each keep the other's change, whichever response lands
   * first (PLAY-024). Two quick taps of the same key can be answered out of
   * order, so only the newest request for a key may change what is shown, and
   * an older confirmation never overwrites a newer one as the revert value.
   * One exception: once the newest has failed and reverted, an older success
   * landing later is what the server now holds, so it is shown too.
   */
  const setPreference = useCallback(
    async (key: Key, value: boolean): Promise<SaveOutcome> => {
      const sequence = (sequences.current.latest[key] ?? 0) + 1;
      sequences.current.latest[key] = sequence;
      const isLatest = (): boolean =>
        sequences.current.latest[key] === sequence;
      const settle = (): void => {
        sequences.current.settled[key] = sequence;
      };
      setPreferences(current => ({...current, [key]: value}));

      const changes: NotificationPreferencesUpdate = {[key]: value};
      try {
        const confirmed = await authService.updatePreferences(changes);
        if (sequence > (sequences.current.confirmed[key] ?? 0)) {
          sequences.current.confirmed[key] = sequence;
          saved.current = {...saved.current, [key]: confirmed[key]};
        }
        if (!isLatest()) {
          showConfirmedIfNewestSettled(
            key,
            sequences.current,
            saved.current,
            setPreferences,
          );
          return 'superseded';
        }
        settle();
        setPreferences(current => ({...current, [key]: confirmed[key]}));
        return 'saved';
      } catch (error) {
        logger.error('Could not save preferences', error);
        if (!isLatest()) {
          return 'superseded';
        }
        settle();
        const previous = saved.current[key];
        setPreferences(current => ({...current, [key]: previous}));
        if (isApiErrorArray(error) && errorContext !== undefined) {
          errorContext.showErrors(error);
          return 'refused';
        }
        return 'failed';
      }
    },
    [errorContext, saved, setPreferences],
  );

  return {preferences, isLoading, setPreference};
}
