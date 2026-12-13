/** Invite-code handling with no I/O (QUAL-018). */

/** Letters and digits only, uppercased, as the server compares codes. */
export function normalizeInviteCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
