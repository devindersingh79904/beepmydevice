/**
 * Entering an admin's invite code. Code problems show on the field; anything
 * else goes to the banner.
 */

import {useCallback, useState} from 'react';

import {INVITE_STRINGS} from '@/constants/strings';
import {isApiErrorArray} from '@services/api';
import {ERROR_PREFIX, INVITE_ERROR_CODES} from '@/types/api';
import type {ApiError} from '@/types/api';
import {INVITE_CODE_LENGTH} from '@utils/constants';

import type {JoinResult} from './useDeviceRegistration';
import {useErrors} from './useErrors';
import {useRegistration} from './useRegistration';

const CODE_FIELDS: readonly string[] = ['invite_code', 'code'];

export type JoinOutcome = JoinResult;

export interface UseJoinNetworkResult {
  /** True when the code has the right length; otherwise puts the error on the field. */
  checkCode: (code: string) => boolean;
  join: (code: string) => Promise<void>;
  isJoining: boolean;
  codeError: string | undefined;
  clearCodeError: () => void;
  outcome: JoinOutcome | null;
}

/** Letters and digits only, as the server compares them. */
export function normalizeInviteCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function codeMessage(errors: ApiError[]): string | undefined {
  const onField = errors.find(
    error =>
      (error.code.startsWith(ERROR_PREFIX.VALIDATION) ||
        error.code === INVITE_ERROR_CODES.INVALID ||
        error.code === INVITE_ERROR_CODES.REQUIRED) &&
      (error.field === undefined || CODE_FIELDS.includes(error.field)),
  );
  return onField?.message;
}

export function useJoinNetwork(): UseJoinNetworkResult {
  const {joinWithCode} = useRegistration();
  const {showErrors} = useErrors();
  const [isJoining, setJoining] = useState(false);
  const [codeError, setCodeError] = useState<string | undefined>();
  const [outcome, setOutcome] = useState<JoinOutcome | null>(null);

  const checkCode = useCallback((code: string): boolean => {
    const valid = normalizeInviteCode(code).length === INVITE_CODE_LENGTH;
    if (!valid) {
      setCodeError(INVITE_STRINGS.CODE_LENGTH_ERROR);
    }
    return valid;
  }, []);

  const join = useCallback(
    async (code: string): Promise<void> => {
      if (!checkCode(code)) {
        return;
      }
      setJoining(true);
      try {
        setOutcome(await joinWithCode(code));
      } catch (error) {
        if (!isApiErrorArray(error)) {
          throw error;
        }
        const message = codeMessage(error);
        setCodeError(message);
        const rest = error.filter(item => item.message !== message);
        if (rest.length > 0) {
          showErrors(rest);
        }
      } finally {
        setJoining(false);
      }
    },
    [checkCode, joinWithCode, showErrors],
  );

  const clearCodeError = useCallback((): void => setCodeError(undefined), []);

  return {checkCode, join, isJoining, codeError, clearCodeError, outcome};
}
