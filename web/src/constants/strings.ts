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
  JOIN_NOTE:
    'Joining makes your account a member of that network. Your phones move into it, apart from any on a network you set up yourself, and any phone you sign in to later joins it too. Its owner can beep them and remove you; only the owner sends alerts.',
  joined: (network: string): string =>
    `You are now a member of ${network}. Your phones ring when its owner beeps them, wherever they are; they show as away until they are on its WiFi.`,
  NAV_LABEL: 'Invites',
} as const;

export const MEMBER_STRINGS = {
  NAV_LABEL: 'Members',
  SECTION_TITLE: 'Network members',
  INTRO:
    'People join your network with an invite code. Removing someone takes their phones off it, and they need a new code to come back.',
  MEMBERS_HEADING: 'Members of your network',
  NO_MEMBERS: 'No members yet.',
  deviceCount: (count: number): string => (count === 1 ? '1 device' : `${count} devices`),
  REMOVE_BUTTON: 'Remove',
  REMOVING: 'Removing…',
  removeTitle: (email: string): string => `Remove ${email}?`,
  REMOVE_MESSAGE:
    'Their phones stop ringing for this network and leave your device list. They need a new invite code to rejoin.',
  JOINED_HEADING: 'Networks you joined',
  NO_JOINED: "You haven't joined anyone else's network.",
  joinedOn: (date: string): string => `Joined ${date}`,
  LEAVE_BUTTON: 'Leave',
  LEAVING: 'Leaving…',
  leaveTitle: (network: string): string => `Leave ${network}?`,
  LEAVE_MESSAGE:
    "Your phones there are taken off it and stop ringing for it. You'll need a new invite code to rejoin.",
  CANCEL: 'Cancel',
  NETWORK_FALLBACK: 'that network',
} as const;
