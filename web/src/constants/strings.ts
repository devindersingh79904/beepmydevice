/**
 * User-facing copy, in one place. Pages import from here rather than writing
 * UI text at the call site. Being migrated page by page.
 */

import {INVITE_CODE_LENGTH} from '@/utils/constants';

export const INVITE_STRINGS = {
  SECTION_TITLE: 'Invites',
  CODE_LABEL: 'Invite code',
  CODE_PLACEHOLDER: 'ABCDE-FGHJK',
  CODE_LENGTH_ERROR: `Enter the ${INVITE_CODE_LENGTH}-character code.`,
  latestMeta: (time: string): string => `Works once. Expires at ${time}.`,
  COPY_BUTTON: 'Copy code',
  COPIED: 'Copied',
  INVITE_NAME: 'Invite to this network',
  INVITE_NOTE: 'A one-time code for a guest phone or another account.',
  CREATE_BUTTON: 'Create invite code',
  OPEN_HEADING: 'Open invites',
  NO_OPEN: 'No open invites.',
  expiresAt: (time: string): string => `Expires at ${time}`,
  REVOKE_BUTTON: 'Revoke',
  JOIN_HEADING: 'Join another network',
  JOIN_BUTTON: 'Join network',
  NETWORK_FALLBACK: 'the network',
  joined: (network: string): string =>
    `You joined ${network}. Your phones join it the next time they register on its WiFi; its owner can alert them, and remove them.`,
  NAV_LABEL: 'Invites',
} as const;
