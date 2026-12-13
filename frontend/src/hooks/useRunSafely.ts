/**
 * Starts an async action from a press handler without letting it float
 * (PLAY-022). A press prop expects `() => void`; handing it a promise means a
 * rejection nobody sees, and in release Hermes drops it, so the tap does
 * nothing. Here an ApiError[] goes to the banner as everywhere else, and
 * anything else is logged and shown as the generic banner.
 */

import {useCallback, useContext} from 'react';

import {ErrorContext} from '@context/ErrorContext';
import {isApiErrorArray} from '@services/api';
import {UNEXPECTED_ERRORS} from '@utils/globalErrors';
import {getLogger} from '@utils/logger';

const logger = getLogger('run-safely');

export type RunSafely = (action: () => Promise<unknown>) => void;

export function useRunSafely(): RunSafely {
  const errorContext = useContext(ErrorContext);
  return useCallback(
    (action: () => Promise<unknown>): void => {
      // Started now, inside the tap; a synchronous throw is caught too.
      let pending: Promise<unknown>;
      try {
        pending = Promise.resolve(action());
      } catch (error) {
        pending = Promise.reject(error);
      }
      pending.catch((error: unknown) => {
        if (isApiErrorArray(error)) {
          errorContext?.showErrors(error);
          return;
        }
        logger.error('An action failed unexpectedly', error);
        errorContext?.showErrors([...UNEXPECTED_ERRORS]);
      });
    },
    [errorContext],
  );
}
