/**
 * Client-side form checks (QUAL-021). They decide only when a form may be
 * submitted and which field to flag; the server validates again and its VAL_*
 * errors are the final word.
 */

import {MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH} from './constants';

/** Something@something.tld, no whitespace. Deliberately loose. */
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** True for a plausible address; surrounding whitespace is ignored. */
export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

/** True when a new password is within the lengths the server enforces. */
export function isValidPassword(password: string): boolean {
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH
  );
}
