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
    'Joining makes your account a member of that network. Your phones move into it, apart from any on a network you set up yourself, and any phone you sign in to later joins it too. You can see and beep its devices; its owner can remove you.',
  joined: (network: string): string =>
    `You are now a member of ${network}. Your phones ring when anyone in it beeps them, wherever they are, and appear in its device list once they are on its WiFi.`,
  // Shown before redeeming (D12): joining moves phones out of where they are now.
  CONFIRM_JOIN_TITLE: 'Move your phones to this network?',
  CONFIRM_JOIN_MESSAGE:
    'Your phones leave the network they are on now and ring for this one instead, apart from any on a network you set up yourself. A network made for you automatically that is left empty is deleted, with its alert history.',
  CONFIRM_JOIN_BUTTON: 'Yes, join',
  JOINING: 'Joining…',
  CANCEL: 'Cancel',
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

/** Document titles come from `legal/documents.json`, so a link never names a stale one. */
export const LEGAL_STRINGS = {
  ACCEPT_PREFIX: 'I have read and accept the',
  AND: 'and',
  acceptLabel: (terms: string, privacy: string): string =>
    `I have read and accept the ${terms} and ${privacy}`,
  OPENS_IN_NEW_TAB: '(opens in a new tab)',
  VIEW: 'View',
} as const;

export const AUTH_STRINGS = {
  ACCOUNT_DELETED: 'Your account was deleted.',
} as const;

export const TERMS_GATE_STRINGS = {
  TITLE: 'Updated Terms',
  BODY: 'The Terms of Service or the Privacy Policy changed since you last accepted them. Please read them and accept to continue.',
  versionNote: (version: string): string => `Version ${version}`,
  ACCEPT: 'Accept and continue',
  ACCEPTING: 'Saving…',
  SIGN_OUT: 'Sign out',
} as const;

export const DELETE_ACCOUNT_STRINGS = {
  DANGER_ZONE: 'Danger zone',
  NAME: 'Delete account',
  NOTE: 'Deletes your account and everything it owns. This cannot be undone.',
  BUTTON: 'Delete account',
  TITLE: 'Delete your account?',
  INTRO: 'This permanently deletes:',
  ITEMS: [
    'every network you own, with every device in it, including guests and members’ phones, its invites, members and alert history;',
    'every phone registered to your account;',
    'your memberships of other people’s networks;',
    'your email address, password and preferences.',
  ],
  IRREVERSIBLE: 'It cannot be undone. Enter your password to confirm.',
  PASSWORD_LABEL: 'Password',
  CANCEL: 'Cancel',
  CONFIRM: 'Delete account',
  DELETING: 'Deleting…',
} as const;

export const RESET_PASSWORD_STRINGS = {
  TITLE: 'Choose a new password',
  SUBTITLE: 'Enter it twice. The link in your email works once.',
  NEW_LABEL: 'New password',
  CONFIRM_LABEL: 'Confirm password',
  SUBMIT: 'Set password',
  WORKING: 'Working…',
  tooShort: (min: number): string => `Use at least ${min} characters.`,
  MISMATCH: 'The two passwords do not match.',
  DONE: 'Your password was changed. Sign in with the new one.',
  MISSING_TOKEN:
    'This reset link is incomplete. Open the link from the email again, or ask for a new one from the sign-in page.',
  INVALID_TOKEN_HINT: 'Ask for a new link from the sign-in page.',
  TO_SIGN_IN: 'Go to sign in',
} as const;

export const ERROR_BOUNDARY_STRINGS = {
  TITLE: 'Something went wrong',
  BODY: 'The dashboard hit an unexpected error. Reloading usually fixes it.',
  RELOAD: 'Reload',
} as const;

export const ALERT_STRINGS = {
  tooManyTargets: (max: number): string =>
    `One alert can name at most ${max} devices. Select fewer, or use Select all to alert every device on the network.`,
  removedDevice: (shortId: string): string => `Removed device (${shortId})`,
  // Result of a send, titled by the overall status the server worked out.
  RESULT_SENT: 'Alert sent',
  RESULT_ALL_SUPPRESSED: 'Notifications are off',
  RESULT_FAILED: 'Alert could not be delivered',
  suppressedNote: (count: number): string =>
    count === 1
      ? "1 device has notifications turned off by its owner, so nothing was sent to it. That is the owner's choice, not a fault."
      : `${count} devices have notifications turned off by their owners, so nothing was sent to them. That is the owners' choice, not a fault.`,
  // Alert details (FEAT-005).
  SENT_TO: 'Sent to',
  // The Alerts filter: an alert matches when any of its targets had the outcome.
  OUTCOME_FILTER_LABEL: 'Target outcome',
  OUTCOME_ALL: 'All outcomes',
  LEGACY_DELIVERY: 'Not recorded',
  LEGACY_NOTE: 'This alert predates per-device records, so only its overall status is known.',
  receivedAt: (when: string): string => `Received ${when}`,
  STATUS_NOTE:
    'Sent means the push was handed to Apple or Google. Received means the device confirmed it arrived. Notifications off means its owner turned them off, so nothing was sent.',
  wholeNetwork: (count: number): string =>
    `All ${count} devices selected. This goes out as one alert to the whole network.`,
  // FE-013: only a device on another network (UNKNOWN) is excluded; offline phones still get the push.
  NONE_ALERTABLE:
    'No device on this network can be alerted. A device that last reported from a different WiFi network cannot be alerted until it is back on this one.',
  SELECT_ALL: 'Select all',
  // The send button. Only ever for an explicit whole-network choice, never an empty selection.
  SEND_TO_NETWORK: 'Send to every device on the network',
  sendToCount: (count: number): string => `Send to ${count}`,
  SENDING: 'Sending…',
  SELECT_ALL_LABEL: 'Select all devices',
  // FEAT-006: these are the sender's own preferences, not the recipient's.
  SOUND_NAME: 'Sound',
  SOUND_LABEL: 'Sound on your own devices',
  VIBRATION_NAME: 'Vibration',
  VIBRATION_LABEL: 'Vibration on your own devices',
  PREFERENCE_NOTE:
    "Your devices only, saved to your account. A recipient's phone follows its owner's settings.",
} as const;

export const ACTIVITY_STRINGS = {
  NO_ALERTS: 'No alerts to measure',
  across: (pushes: string, alerts: string): string => `Across ${pushes} in the last ${alerts}`,
  // Notifications off is the owner's choice, so it is reported beside the rate, not in it.
  suppressed: (n: number): string => `; ${n} with notifications off`,
} as const;

export const DASHBOARD_STRINGS = {
  ALERTABLE_LABEL: 'Can be alerted',
  ALERTABLE_ALL: 'Every device on this network',
  alertableOthers: (count: number): string => `${count} on another network`,
  ALERTS_TODAY_LABEL: 'Alerts today',
  ALERTS_TODAY_NOTE: 'Since midnight',
  FEED_LABEL: 'Status feed',
  FEED_LIVE: 'Live',
  FEED_RECONNECTING: 'Reconnecting',
  FEED_LIVE_NOTE: 'Device status is up to date',
  FEED_RECONNECTING_NOTE: 'Showing the last known state',
  DEVICES_TITLE: 'Your devices',
  VIEW_ALL: 'View all',
  SEND_ALERT: 'Send alert',
  COLUMN_DEVICE: 'Device',
  COLUMN_TYPE: 'Type',
  COLUMN_STATUS: 'Status',
  COLUMN_BATTERY: 'Battery',
  COLUMN_LAST_SEEN: 'Last seen',
  COLUMN_ACTIONS: 'Actions',
  COLUMN_ADDRESS: 'Address',
  // Only UNKNOWN blocks an alert (FE-013); an offline phone is still pushed to.
  NOT_ALERTABLE_HINT: 'This device is on another network',
  NO_DEVICES_TITLE: 'No devices found',
  NO_DEVICES_BODY:
    'Register your first device using the mobile app — a browser cannot join a WiFi alert group on its own.',
  WIFI_TITLE: 'Devices on your WiFi',
  // FE-006: registered devices are listed once, above; this panel is what a scan found.
  WIFI_INTRO:
    'Other things a phone found on this network, without the app. Devices with the app installed are listed under Your devices.',
  UNNAMED_DEVICE: 'Unnamed device',
  UNKNOWN_TYPE: 'Unknown',
  IGNORE: 'Ignore',
  NOTHING_SCANNED_TITLE: 'Nothing scanned yet',
  NOTHING_SCANNED_BODY:
    'Open the mobile app and press Scan this WiFi to see what else is on your network.',
  DISCOVERY_NOTE:
    'Discovered devices are found by asking the network who is advertising a service and by probing each address in turn. That finds TVs, printers, speakers and routers — it does not find phones or laptops, which advertise nothing and answer nothing. This is what was discovered, not everything that is connected.',
} as const;
