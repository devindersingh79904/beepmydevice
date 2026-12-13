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
    'This phone rings when anyone in the network beeps it. As a guest it cannot send alerts.',
  JOINED_MEMBER:
    'This phone rings when anyone in the network beeps it, and you can beep its devices too.',
  JOINED_AWAY:
    'It appears in the device list once it is connected to that WiFi.',
  // Shown before redeeming (D12): joining moves phones out of where they are now.
  CONFIRM_JOIN_TITLE_MEMBER: 'Move your phones to this network?',
  CONFIRM_JOIN_MESSAGE_MEMBER:
    'Your phones leave the network they are on now and ring for this one instead, apart from any on a network you set up yourself. A network made for you automatically that is left empty is deleted, with its alert history.',
  CONFIRM_JOIN_TITLE_GUEST: 'Move this phone to this network?',
  CONFIRM_JOIN_MESSAGE_GUEST:
    'This phone leaves any network it is on now and rings for this one instead.',
  CONFIRM_JOIN_BUTTON: 'Yes, join',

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

export const API_STRINGS = {
  UNREACHABLE:
    'Could not reach the server. Check your connection and try again.',
  UNEXPECTED_RESPONSE:
    'Unexpected response from the server. If you are on a WiFi that needs a sign-in page, sign in there and try again.',
} as const;

export const LEGAL_STRINGS = {
  versionLine: (version: string, date: string): string =>
    `Version ${version} · Last updated ${date}`,
  ACCEPT_TITLE: 'Terms and privacy',
  ACCEPT_HEADING: 'Before you start',
  ACCEPT_INTRO:
    'BeepMyDevice reads which WiFi this phone is on and sends it to our server, so the phones on one network can beep each other. Please read how it works and what it collects.',
  UPDATED_HEADING: 'We updated our terms',
  UPDATED_INTRO:
    'Please read the new Terms of Service and Privacy Policy and accept them to keep using BeepMyDevice.',
  CONSENT_PREFIX: 'I have read and accept the ',
  CONSENT_AND: ' and ',
  TERMS_LINK: 'Terms of Service',
  PRIVACY_LINK: 'Privacy Policy',
  CONSENT_LABEL:
    'I have read and accept the Terms of Service and Privacy Policy',
  ACCEPT_BUTTON: 'Accept and continue',
  SIGN_OUT: 'Sign out',
  /** Signed out: an account holds its own acceptance, asked for after sign-in. */
  SIGN_IN_INSTEAD: 'Sign in instead',
  ACCEPTED_PREFIX: 'You have accepted the ',
  ACCEPTED_SUFFIX: ' on this phone.',
  TERMS_ROW: 'Terms of service',
  PRIVACY_ROW: 'Privacy policy',
} as const;

export const DISCLOSURE_STRINGS = {
  TITLE: 'Location access',
  HEADING: 'This app reads your WiFi network',
  POINTS: [
    'To group the devices on your network, BeepMyDevice reads two things about the WiFi this phone is connected to: the router identifier (BSSID) and the network name (SSID).',
    'Android treats both as location information, so the app asks for location permission. Choose "Precise": with "Approximate", Android hides the router identifier.',
    'Both are sent to the BeepMyDevice server when this phone registers and with each heartbeat while the app is open.',
    'The app never reads your GPS position and never uses them to track where you are.',
  ],
  CONTINUE: 'Continue',
  NOT_NOW: 'Not now',
  FOOTNOTE: "You can change this at any time in the phone's settings.",
} as const;

/** The notices shown while this phone cannot be found or beeped. */
export const SETUP_STRINGS = {
  LOCATION_OFF_TITLE: 'Location is off for BeepMyDevice',
  LOCATION_OFF_MESSAGE:
    'Without it the app cannot tell which WiFi this phone is on, so the phone cannot join your network or be beeped.',
  LOCATION_BLOCKED_MESSAGE:
    'Turn location on for BeepMyDevice in the system settings, so the app can tell which WiFi this phone is on.',
  LOCATION_ALLOW: 'Allow location',
  APPROXIMATE_TITLE: 'Precise location needed',
  APPROXIMATE_MESSAGE:
    'With approximate location, Android hides the WiFi router identifier this app needs. Allow precise location for BeepMyDevice.',
  APPROXIMATE_ALLOW: 'Allow precise location',
  NO_WIFI_TITLE: 'No WiFi network found',
  NO_WIFI_MESSAGE:
    "Connect this phone to WiFi and turn on the phone's location setting, then try again.",
  TRY_AGAIN: 'Try again',
  NOTIFICATIONS_OFF_TITLE: 'Notifications are off',
  NOTIFICATIONS_OFF_MESSAGE:
    'This phone cannot ring when someone beeps it. Turn on notifications for BeepMyDevice.',
  NOTIFICATIONS_BLOCKED_MESSAGE:
    'Notifications or the "Device alerts" channel are turned off for BeepMyDevice in the system settings, so this phone cannot ring.',
  NOTIFICATIONS_TURN_ON: 'Turn on',
  NOTIFICATIONS_PREPROMPT_TITLE: 'Let this phone ring',
  NOTIFICATIONS_PREPROMPT_MESSAGE:
    'BeepMyDevice uses notifications to ring this phone when someone on your WiFi beeps it. Android will ask you next.',
  OPEN_SETTINGS: 'Open settings',
  SYSTEM_NOTIFICATIONS: 'System notifications',
  SYSTEM_ON: 'On',
  SYSTEM_OFF: 'Off',
  SYSTEM_OFF_SUB: 'Off in system settings. Tap to turn on.',
  HIBERNATION_TITLE: 'Keep alerts working',
  HIBERNATION_MESSAGE:
    'Android pauses apps you rarely open and takes back their permissions, and then this phone stops ringing. Turn off "Pause app activity if unused" for BeepMyDevice.',
  HIBERNATION_ROW: 'Keep alerts working',
  HIBERNATION_ON: 'On',
  HIBERNATION_OFF: 'Off',
  HIBERNATION_OFF_SUB:
    'Android may pause this app if unused. Tap to turn that off.',
  DND_ROW: 'Ring through Do Not Disturb',
  DND_ALLOWED: 'Allowed',
  DND_NOT_ALLOWED: 'Not allowed',
  DND_EXPLAIN:
    'Android lets an alert ring through Do Not Disturb only if you allow BeepMyDevice to. Tap to open the setting, turn BeepMyDevice on, then come back.',
} as const;

export const NOTIFICATION_SETTINGS_STRINGS = {
  TITLE: 'Notifications',
  SECTION_BEHAVIOR: 'ALERT BEHAVIOR',
  SECTION_DELIVERY: 'KEEP ALERTS RINGING',
  ON_SILENT_LABEL: 'Alert even on silent mode',
  ON_SILENT_SUB: 'Play alert sound even if device is muted',
  ON_SILENT_INFO:
    'When enabled, alerts ring on the alarm volume, even if your device is on silent mode.',
  SAVE: 'Save',
  SAVING: 'Saving…',
  SAVED: 'Saved',
  SAVE_FAILED: 'Not saved. Try again.',
} as const;

/** The ringing alert notification (services/alarm.ts). */
export const ALERT_STRINGS = {
  /** Used only if a push arrives without its own title or body. */
  FALLBACK_TITLE: 'BeepMyDevice',
  FALLBACK_BODY: 'Someone is looking for this device!',
  STOP: 'Stop',
} as const;

export const LOGOUT_STRINGS = {
  BUTTON: 'Log out',
  TITLE: 'Log out?',
  /** True since REL-015: logout clears this phone's push token on the server and in Firebase. */
  MESSAGE: "You'll stop receiving device alerts on this phone.",
  CONFIRM: 'Log out',
} as const;

export const ACCOUNT_STRINGS = {
  DELETE_ROW: 'Delete account',
  DELETE_ROW_SUB: 'Remove your account and its data',
  DELETE_TITLE: 'Delete account',
  DELETE_HEADING: 'Delete your account',
  DELETE_INTRO: 'This deletes, at once and for good:',
  DELETE_POINTS: [
    'Your account, email address and settings.',
    'Every phone registered to your account.',
    "Every network you own, with every device in it (guests and members' phones too), its invites and its alert history.",
    'Your memberships of other networks.',
  ],
  WEB_NOTE:
    'You can also delete your account in the web dashboard, or by email: see app.beepmydevice.com/delete-account.',
  PASSWORD_LABEL: 'Password',
  PASSWORD_PLACEHOLDER: 'Your password, to confirm',
  DELETE_BUTTON: 'Delete account',
  CONFIRM_TITLE: 'Delete your account for good?',
  CONFIRM_MESSAGE: 'This cannot be undone.',
  CONFIRM_LABEL: 'Delete',
} as const;

export const REGISTER_STRINGS = {
  TITLE: 'Create account',
  SUBTITLE: 'One account, all your devices',
  EMAIL_LABEL: 'Email',
  EMAIL_PLACEHOLDER: 'you@example.com',
  EMAIL_VALID: '✓ Looks good',
  EMAIL_TYPING: 'Keep typing…',
  PASSWORD_LABEL: 'Password',
  passwordPlaceholder: (length: number): string => `${length}+ characters`,
  CONFIRM_LABEL: 'Confirm password',
  CONFIRM_PLACEHOLDER: 'Repeat password',
  PASSWORDS_MATCH: '✓ Passwords match',
  PASSWORDS_DIFFER: "✗ Passwords don't match",
  STRENGTH_LABELS: ['', 'Weak', 'Medium', 'Strong'],
  SUBMIT: 'Create account',
  HAVE_ACCOUNT: 'Already have an account? ',
  SIGN_IN: 'Sign in',
} as const;

export const DASHBOARD_STRINGS = {
  FINDING_NETWORK: 'Finding network…',
  onlineCount: (online: number, total: number): string =>
    `${online} of ${total} devices online`,
  /** Beside the count, never instead of it: the list is still usable (FE-018). */
  RECONNECTING: 'Reconnecting…',
  SCAN_FAILED: 'Could not scan this network',
  ALERT_SENT: 'Device alert sent!',
  ALERT_FAILED: 'Failed to send alert',
  /** SUPPRESSED (ALERT_006): nothing was sent, and that is not a failure. */
  ALERT_SUPPRESSED:
    'Notifications are off on that device, so it was not beeped',
  SCAN_NOTE:
    'Finds TVs, printers and speakers on this network. Phones and laptops usually stay hidden, so this is not everything that is connected. Scanning sends the addresses and names of the devices it finds to our server, where they are kept for 24 hours. Results appear on the web dashboard.',
} as const;

export const ERROR_BOUNDARY_STRINGS = {
  TITLE: 'Something went wrong',
  MESSAGE:
    'BeepMyDevice hit an unexpected problem. Restart to carry on; your devices are not affected.',
  RESTART: 'Restart',
  /** The banner for a failure that was not an API error (PLAY-022). */
  UNEXPECTED: 'Something went wrong. Please try again.',
} as const;

/** The prompt shown when the API needs a newer app (PLAY-045). */
export const UPDATE_STRINGS = {
  TITLE: 'Update BeepMyDevice',
  MESSAGE:
    'This version is too old for the BeepMyDevice service, so alerts may not reach this phone. Update the app to keep it ringing.',
  UPDATE: 'Update',
  LATER: 'Later',
} as const;

/** One help topic: a title and its sections, each a heading and its steps. */
export interface HelpTopic {
  title: string;
  intro: string;
  sections: readonly {heading: string; steps: readonly string[]}[];
}

/** Settings > "How to register a device?" (R-008). */
export const REGISTER_HELP: HelpTopic = {
  title: 'Register a device',
  intro:
    'A device appears here once the BeepMyDevice app is installed on it and it is connected to this WiFi. Only a phone with the app can ring; TVs, printers and other things a scan finds cannot.',
  sections: [
    {
      heading: 'Your own phone',
      steps: [
        'Install BeepMyDevice and connect the phone to this WiFi.',
        'Sign in with your account. The phone registers itself and appears under Manage devices.',
        'Allow location when asked: Android shows which WiFi the phone is on only to apps with location access.',
        'Allow notifications, or the phone cannot ring.',
      ],
    },
    {
      heading: "Someone else's phone",
      steps: [
        'In Settings, tap "Invite to this network" and share the code.',
        'On their phone, they install BeepMyDevice, connect to this WiFi and tap "Join as a guest" on the sign-in screen, or "Join a network" in Settings if they have an account.',
        'They enter the code. A guest needs no account: it rings when beeped, but cannot beep others.',
      ],
    },
  ],
};

/**
 * Settings > Notifications > "Battery settings" (PLAY-039). Some Android
 * makers stop background apps beyond what stock Android does, and a stopped
 * app's alerts arrive late or not at all. Names differ by version; these are
 * the usual ones.
 */
export const BATTERY_HELP: HelpTopic = {
  title: 'Battery settings',
  intro:
    'Some phones stop apps in the background to save battery, and then an alert can arrive late or not ring at all. If this phone missed an alert, allow BeepMyDevice to run in the background. The exact names vary with the phone and its Android version.',
  sections: [
    {
      heading: 'Every Android phone',
      steps: [
        'Settings > Apps > BeepMyDevice > Battery (or App battery usage): choose Unrestricted.',
        'Turn off "Pause app activity if unused" on the same page, if it is there.',
      ],
    },
    {
      heading: 'Samsung',
      steps: [
        'Settings > Battery > Background usage limits: make sure BeepMyDevice is not in "Sleeping apps" or "Deep sleeping apps", and add it to "Never sleeping apps".',
      ],
    },
    {
      heading: 'Xiaomi, Redmi and POCO',
      steps: [
        'Settings > Apps > Manage apps > BeepMyDevice > Battery saver: choose No restrictions.',
        'Turn on Autostart on the same page.',
      ],
    },
    {
      heading: 'OnePlus, OPPO and realme',
      steps: [
        "Settings > Battery > Battery optimization (or App battery management): set BeepMyDevice to Don't optimize, and allow background activity.",
      ],
    },
    {
      heading: 'Huawei and Honor',
      steps: [
        'Settings > Battery > App launch: turn off "Manage automatically" for BeepMyDevice and leave all three switches on.',
      ],
    },
  ],
};

export const HELP_STRINGS = {
  REGISTER_ROW: 'How to register a device?',
  BATTERY_ROW: 'Battery settings',
  BATTERY_ROW_SUB: 'If alerts arrive late or not at all on this phone',
  OPEN_APP_SETTINGS: 'Open app settings',
} as const;

/** The toast for each way a send can end (dashboard and device detail alike). */
export const ALERT_OUTCOME_TOASTS = {
  sent: {tone: 'success', text: DASHBOARD_STRINGS.ALERT_SENT},
  suppressed: {tone: 'info', text: DASHBOARD_STRINGS.ALERT_SUPPRESSED},
  failed: {tone: 'error', text: DASHBOARD_STRINGS.ALERT_FAILED},
} as const;

/** One device's outcome in its alert history (FEAT-005). */
export const ALERT_HISTORY_STRINGS = {
  PENDING: 'Sending…',
  SENT: '✓ Sent',
  RECEIVED: '✓ Received',
  SUPPRESSED: 'Notifications off',
  FAILED: '✗ Failed',
} as const;

/** The offline banner (FEAT-016). */
export const OFFLINE_STRINGS = {
  TITLE: 'No connection',
  MESSAGE:
    'Alerts and device status will update when this phone is back online.',
} as const;
