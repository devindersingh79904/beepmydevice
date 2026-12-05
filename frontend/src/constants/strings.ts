/**
 * User-facing copy, in one place. Screens and hooks import from here rather
 * than writing UI text at the call site. Being migrated screen by screen.
 */

import {INVITE_CODE_LENGTH} from '@utils/constants';

export const INVITE_STRINGS = {
  CODE_LABEL: 'Invite code',
  CODE_PLACEHOLDER: 'ABCDE-FGHJK',
  CODE_LENGTH_ERROR: `Enter the ${INVITE_CODE_LENGTH}-character code`,
  NETWORK_FALLBACK: 'the network',
  MY_NETWORK_FALLBACK: 'my network',

  JOIN_TITLE: 'Join a network',
  JOIN_HEADING: 'Enter an invite code',
  JOIN_INTRO:
    "Ask the network's owner to create one in BeepMyDevice. A code works once and expires after a short while.",
  JOIN_NO_WIFI:
    'Connect to WiFi and allow location access, so the app can read which network this phone is on, then try again.',
  JOIN_BUTTON: 'Join network',
  joinedHeading: (network: string): string => `You're on ${network}`,
  JOINED_GUEST:
    "This phone rings when the network's owner beeps it. As a guest it cannot send alerts.",
  JOINED_MEMBER: "This phone rings when the network's owner beeps it.",
  JOINED_AWAY: 'It shows as away until it is connected to that WiFi.',

  INVITE_TITLE: 'Invite to network',
  INVITE_INTRO:
    'Someone joins this network by entering a code you give them, as a guest or with their own account. Being on your WiFi is not enough.',
  CREATE_BUTTON: 'Create invite code',
  LATEST_LABEL: 'INVITE CODE',
  latestMeta: (time: string): string => `Works once. Expires at ${time}.`,
  SHARE_BUTTON: 'Share code',
  shareMessage: (network: string, code: string): string =>
    `Join ${network} on BeepMyDevice with invite code ${code}`,
  OPEN_SECTION: 'OPEN INVITES',
  NO_OPEN: 'No open invites',
  expiresAt: (time: string): string => `Expires at ${time}`,
  REVOKE_BUTTON: 'Revoke',

  SETTINGS_INVITE: 'Invite to this network',
  SETTINGS_INVITE_SUB: 'Create a one-time code for a guest or another account',
  SETTINGS_JOIN: 'Join a network',
  SETTINGS_JOIN_SUB: "Enter a code from another network's owner",
  LOGIN_PROMPT: 'Have an invite code? ',
  LOGIN_LINK: 'Join as a guest',
} as const;

export const MEMBER_STRINGS = {
  TITLE: 'Network members',
  INTRO:
    'People join your network with an invite code. Removing someone takes their phones off it, and they need a new code to come back.',
  MEMBERS_SECTION: 'MEMBERS OF YOUR NETWORK',
  NO_MEMBERS: 'No members yet',
  deviceCount: (count: number): string =>
    count === 1 ? '1 device' : `${count} devices`,
  REMOVE_BUTTON: 'Remove',
  removeTitle: (email: string): string => `Remove ${email}?`,
  REMOVE_MESSAGE:
    'Their phones stop ringing for this network. They need a new invite code to rejoin.',
  REMOVED: 'Member removed',
  JOINED_SECTION: 'NETWORKS YOU JOINED',
  NO_JOINED: "You haven't joined anyone else's network",
  joinedOn: (date: string): string => `Joined ${date}`,
  LEAVE_BUTTON: 'Leave',
  leaveTitle: (network: string): string => `Leave ${network}?`,
  LEAVE_MESSAGE:
    "Your phones stop ringing for that network. You'll need a new invite code to rejoin.",
  LEFT: 'You left the network',

  SETTINGS_MEMBERS: 'Network members',
  SETTINGS_MEMBERS_SUB: 'See who joined, remove someone, or leave a network',
  SETTINGS_CLAIM: 'Use this WiFi as my network',
  SETTINGS_CLAIM_SUB: 'Start a separate network of your own here',
  CLAIM_TITLE: 'Use this WiFi as your network?',
  CLAIM_MESSAGE:
    'This phone leaves the network it is in now and starts one of your own on this WiFi. Only people you invite can join it.',
  CLAIM_CONFIRM: 'Use this WiFi',
  claimed: (network: string): string => `This phone is now on ${network}`,
  CLAIM_NO_WIFI: 'Connect to WiFi and allow location access, then try again.',
} as const;
