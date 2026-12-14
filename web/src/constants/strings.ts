/**
 * User-facing copy, in one place (D9, QUAL-001). Pages, components and the
 * synthesised API errors import from here rather than writing UI text at the
 * call site; tests assert through the same constants. Interpolated copy is a
 * function, so the sentence stays whole and translatable.
 */

import type {AlertStatus, DeliveryStatus, DeviceStatus, DeviceType} from '@/types/models';
import {INVITE_CODE_LENGTH, NETWORK_NAME_MAX_LENGTH} from '@/utils/constants';

/* --- shared -------------------------------------------------------------- */

/** Words more than one screen uses. */
export const COMMON_STRINGS = {
  APP_NAME: 'BeepMyDevice',
  CANCEL: 'Cancel',
  CLOSE: 'Close',
  DONE: 'Done',
  DISMISS: 'Dismiss',
  REMOVE: 'Remove',
  REMOVING: 'Removing…',
  SAVE: 'Save',
  SAVING: 'Saving…',
  WORKING: 'Working…',
  SEND_ALERT: 'Send alert',
  CLEAR_FILTERS: 'Clear filters',
  PREVIOUS: 'Previous',
  NEXT: 'Next',
  pageOf: (page: number, total: number): string => `Page ${page} of ${total}`,
  UNNAMED_DEVICE: 'Unnamed device',
  /** A value the API has not reported. */
  NO_VALUE: '—',
  GUEST: 'Guest',
  SHOW_PASSWORD: 'Show password',
  HIDE_PASSWORD: 'Hide password',
  PASSWORD_MISMATCH: 'The two passwords do not match.',
  UNKNOWN_STATUS_NOTE: ' — this device answered from a different WiFi network',
} as const;

/* --- labels for API enums (QUAL-004) ---------------------------------------- */

export const DEVICE_TYPE_LABEL: Record<DeviceType, string> = {
  ios: 'iOS',
  android: 'Android',
  windows: 'Windows',
  macos: 'macOS',
};

/** The same words as the mobile app's status badge (QUAL-004). */
export const DEVICE_STATUS_LABEL: Record<DeviceStatus, string> = {
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  UNKNOWN: 'Off network',
};

export const ALERT_STATUS_LABEL: Record<AlertStatus, string> = {
  SENT: 'Sent',
  RECEIVED: 'Received',
  FAILED: 'Failed',
};

/** One target's outcome. SUPPRESSED is worded as the reason: it is not a failure. */
export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  PENDING: 'Pending',
  SENT: 'Sent',
  RECEIVED: 'Received',
  FAILED: 'Failed',
  SUPPRESSED: 'Notifications off',
};

/** How many devices a logged alert named. */
export const ALERT_KIND_LABEL: Record<'Single' | 'Multiple', string> = {
  Single: 'Single',
  Multiple: 'Multiple',
};

/* --- time (mirrored, QUAL-029) ------------------------------------------- */

/**
 * Relative and absolute time words. The relative words are mirrored in the
 * mobile app's `TIME_STRINGS` (`frontend/src/constants/strings.ts`), "Yesterday"
 * included; `utils/mirrors.test.ts` here and `__tests__/utils.test.ts` there
 * fail if they drift (QUAL-029).
 */
export const TIME_STRINGS = {
  NEVER: 'Never',
  UNKNOWN: 'Unknown',
  JUST_NOW: 'Just now',
  minutesAgo: (minutes: number): string => `${minutes} min ago`,
  hoursAgo: (hours: number): string => (hours === 1 ? '1 hour ago' : `${hours} hours ago`),
  daysAgo: (days: number): string => (days === 1 ? 'Yesterday' : `${days} days ago`),
  today: (time: string): string => `Today ${time}`,
  yesterday: (time: string): string => `Yesterday ${time}`,
  dateTime: (date: string, time: string): string => `${date}, ${time}`,
} as const;

/* --- API errors the client synthesises ------------------------------------ */

export const API_ERROR_STRINGS = {
  UNREACHABLE: 'Could not reach the server. Check that the API is running.',
  /** A refresh that could not reach the server: the session is kept for the next try. */
  REFRESH_UNREACHABLE: 'Could not reach the server.',
  TIMEOUT: 'The server took too long to respond.',
  noErrorBody: (status: number): string => `The server returned ${status} without an error body.`,
  EMPTY_BODY: 'The server returned an empty response body.',
  SUPERSEDED: 'Another tab signed in as someone else, so the request was not sent.',
  GENERIC: 'Something went wrong.',
} as const;

/* --- chrome -------------------------------------------------------------- */

export const LAYOUT_STRINGS = {
  NAV_DASHBOARD: 'Dashboard',
  NAV_DEVICES: 'Devices',
  NAV_ACTIVITY: 'Activity',
  NAV_ALERTS: 'Alerts',
  NAV_SETTINGS: 'Settings',
  SECTIONS_LABEL: 'Sections',
  LOG_OUT: 'Log out',
  LIVE: 'Live',
  RECONNECTING: 'Reconnecting…',
  // The server evicted this tab's socket for one opened elsewhere (BE-030).
  PAUSED: 'Live updates paused: open in another tab',
  RECONNECT: 'Reconnect',
} as const;

/* --- invites and members --------------------------------------------------- */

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
  CANCEL: COMMON_STRINGS.CANCEL,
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
  REMOVE_BUTTON: COMMON_STRINGS.REMOVE,
  REMOVING: COMMON_STRINGS.REMOVING,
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
  CANCEL: COMMON_STRINGS.CANCEL,
  NETWORK_FALLBACK: 'that network',
} as const;

/* --- legal, sign-in and account ---------------------------------------------- */

/** Document titles come from `legal/documents.json`, so a link never names a stale one. */
export const LEGAL_STRINGS = {
  ACCEPT_PREFIX: 'I have read and accept the',
  AND: 'and',
  acceptLabel: (terms: string, privacy: string): string =>
    `I have read and accept the ${terms} and ${privacy}`,
  OPENS_IN_NEW_TAB: '(opens in a new tab)',
  VIEW: 'View',
  SEPARATOR: ' · ',
} as const;

export const AUTH_STRINGS = {
  ACCOUNT_DELETED: 'Your account was deleted.',
} as const;

export const AUTH_PAGE_STRINGS = {
  LOGIN_TITLE: 'Sign in',
  LOGIN_SUBTITLE: 'Manage the devices on your network.',
  LOGIN_SUBMIT: 'Sign in',
  REGISTER_TITLE: 'Create account',
  REGISTER_SUBTITLE: 'The first device you register claims the network.',
  REGISTER_SUBMIT: 'Create account',
  FORGOT_TITLE: 'Reset password',
  FORGOT_SUBTITLE: 'We will send a link to your email address.',
  FORGOT_SUBMIT: 'Send reset link',
  EMAIL_LABEL: 'Email',
  PASSWORD_LABEL: 'Password',
  CONFIRM_LABEL: 'Confirm password',
  // Must not confirm whether the address exists.
  RESET_SENT: 'If that address has an account, a reset link is on its way.',
  TO_REGISTER: 'Create account',
  TO_FORGOT: 'Forgot password?',
  TO_LOGIN: 'Back to sign in',
  WORKING: COMMON_STRINGS.WORKING,
} as const;

export const TERMS_GATE_STRINGS = {
  TITLE: 'Updated Terms',
  BODY: 'The Terms of Service or the Privacy Policy changed since you last accepted them. Please read them and accept to continue.',
  versionNote: (version: string): string => `Version ${version}`,
  ACCEPT: 'Accept and continue',
  ACCEPTING: COMMON_STRINGS.SAVING,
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
  CANCEL: COMMON_STRINGS.CANCEL,
  CONFIRM: 'Delete account',
  DELETING: 'Deleting…',
} as const;

export const RESET_PASSWORD_STRINGS = {
  TITLE: 'Choose a new password',
  SUBTITLE: 'Enter it twice. The link in your email works once.',
  NEW_LABEL: 'New password',
  CONFIRM_LABEL: 'Confirm password',
  SUBMIT: 'Set password',
  WORKING: COMMON_STRINGS.WORKING,
  tooShort: (min: number): string => `Use at least ${min} characters.`,
  MISMATCH: COMMON_STRINGS.PASSWORD_MISMATCH,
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

/* --- alerts ---------------------------------------------------------------- */

export const ALERT_STRINGS = {
  DIALOG_TITLE: 'Send alert',
  tooManyTargets: (max: number): string =>
    `One alert can name at most ${max} devices. Select fewer, or use Select all to alert every device on the network.`,
  removedDevice: (shortId: string): string => `Removed device (${shortId})`,
  alertDevice: (name: string): string => `Alert ${name}`,
  // Result of a send, titled by the overall status the server worked out.
  RESULT_SENT: 'Alert sent',
  RESULT_ALL_SUPPRESSED: 'Notifications are off',
  RESULT_FAILED: 'Alert could not be delivered',
  RESULT_ALERT: 'Alert',
  wentTo: (devices: string): string => ` went to ${devices}`,
  REACHED_ALL: '.',
  reachedSome: (reached: number, total: number): string => `, reaching ${reached} of ${total}.`,
  RESULT_COLUMN_DEVICE: 'Device',
  RESULT_COLUMN_RESULT: 'Result',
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

export const ALERTS_PAGE_STRINGS = {
  RANGE_LABEL: 'Date range',
  RANGE_ALL: 'All time',
  RANGE_7: 'Last 7 days',
  RANGE_30: 'Last 30 days',
  DEVICE_LABEL: 'Device',
  DEVICE_ALL: 'All devices',
  HISTORY_TITLE: 'Full alert history',
  inTotal: (alerts: string): string => `${alerts} in total`,
  COLUMN_TIMESTAMP: 'Timestamp',
  COLUMN_SENT_BY: 'Sent by',
  COLUMN_DEVICES: 'Devices',
  COLUMN_TYPE: 'Type',
  COLUMN_STATUS: 'Status',
  COLUMN_ACTION: 'Action',
  // GET /alerts/logs returns only the caller's own alerts.
  SENT_BY_YOU: 'You',
  VIEW: 'View',
  NO_ALERTS_TITLE: 'No alerts found',
  NO_MATCH: 'No alert on this page matches these filters.',
  NO_ALERTS_BODY: 'Alerts you send will be listed here, newest first.',
  FILTERS_THIS_PAGE: ' — filters apply to this page only',
  DETAIL_TITLE: 'Alert details',
  ALERT_ID: 'Alert ID',
  TIMESTAMP: 'Timestamp',
  STATUS: 'Status',
} as const;

export const ACTIVITY_STRINGS = {
  NO_ALERTS: 'No alerts to measure',
  across: (pushes: string, alerts: string): string => `Across ${pushes} in the last ${alerts}`,
  // Notifications off is the owner's choice, so it is reported beside the rate, not in it.
  suppressed: (n: number): string => `; ${n} with notifications off`,
  WEEK_LABEL: 'Alerts this week',
  lastDays: (days: number): string => `Last ${days} days`,
  RATE_LABEL: 'Delivery rate',
  percent: (rate: number): string => `${rate}%`,
  TOP_LABEL: 'Most alerted',
  NO_ALERTS_YET: 'No alerts yet',
  chartTitle: (days: number): string => `Alert activity (last ${days} days)`,
  chartLabel: (days: number, values: string): string =>
    `Alerts per day over the last ${days} days: ${values}`,
  RECENT_TITLE: 'Recent activity',
  COLUMN_TIMESTAMP: 'Timestamp',
  COLUMN_DEVICES: 'Devices',
  COLUMN_STATUS: 'Status',
  EMPTY_TITLE: 'No activity yet',
  EMPTY_BODY: 'Alerts you send will be listed here, newest first.',
} as const;

/** Countable nouns for `count()`. */
export const NOUNS = {
  ALERT: ['alert', 'alerts'],
  PUSH: ['push', 'pushes'],
  DEVICE: ['device', 'devices'],
} as const;

/* --- dashboard and devices --------------------------------------------------- */

export const DASHBOARD_STRINGS = {
  ALERTABLE_LABEL: 'Can be alerted',
  ALERTABLE_ALL: 'Every device on this network',
  alertableOthers: (count: number): string => `${count} on another network`,
  ALERTS_TODAY_LABEL: 'Alerts today',
  ALERTS_TODAY_NOTE: 'Since midnight',
  // FEAT-009: the canvas's WiFi status tile, from the network record.
  NETWORK_LABEL: 'WiFi network',
  FEED_LIVE_NOTE: 'Device status is up to date',
  FEED_RECONNECTING_NOTE: 'Showing the last known state',
  FEED_PAUSED_NOTE: 'Paused here while open in another tab',
  DEVICES_TITLE: 'Your devices',
  VIEW_ALL: 'View all',
  SEND_ALERT: COMMON_STRINGS.SEND_ALERT,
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
  UNNAMED_DEVICE: COMMON_STRINGS.UNNAMED_DEVICE,
  UNKNOWN_TYPE: 'Unknown',
  IGNORE: 'Ignore',
  NOTHING_SCANNED_TITLE: 'Nothing scanned yet',
  NOTHING_SCANNED_BODY:
    'Open the mobile app and press Scan this WiFi to see what else is on your network.',
  DISCOVERY_NOTE:
    'Discovered devices are found by asking the network who is advertising a service and by probing each address in turn. That finds TVs, printers, speakers and routers — it does not find phones or laptops, which advertise nothing and answer nothing. This is what was discovered, not everything that is connected.',
} as const;

export const DEVICES_STRINGS = {
  SEARCH_LABEL: 'Search devices',
  SEARCH_PLACEHOLDER: 'Search devices',
  STATUS_FILTER_LABEL: 'Filter by status',
  STATUS_ALL: 'All status',
  STATUS_ONLINE: 'Online',
  STATUS_OFFLINE: 'Offline',
  SORT_LABEL: 'Sort by',
  SORT_NAME: 'Sort by name',
  SORT_STATUS: 'Sort by status',
  SORT_BATTERY: 'Sort by battery',
  COLUMN_NAME: 'Device name',
  COLUMN_TYPE: 'Type',
  COLUMN_STATUS: 'Status',
  COLUMN_BATTERY: 'Battery',
  COLUMN_HEARTBEAT: 'Last heartbeat',
  COLUMN_ACTIONS: 'Actions',
  DETAILS: 'Details',
  detailsLabel: (name: string): string => `Details for ${name}`,
  removeLabel: (name: string): string => `Remove ${name}`,
  EMPTY_TITLE: 'No devices found',
  EMPTY_FILTERED: 'No device matches these filters.',
  EMPTY_BODY: 'Register your first device using the mobile app.',
} as const;

export const REMOVE_DEVICE_STRINGS = {
  TITLE: 'Remove device',
  willStop: ' will stop appearing here and can no longer be alerted.',
  // What the server does (device_service.remove_device): a guest's row is
  // deleted, and only a new invite lets it register again (D1).
  GUEST_NOTE: 'This is a guest device. To rejoin, it will need a new invite code from you.',
  // The list does not say whether an owned device is the admin's or an invited
  // member's, so this covers both truthfully: a member's device takes the
  // member, and every other device of theirs, with it (membership expel).
  OWNER_NOTE:
    "If it is yours, you can register it again from the mobile app. If it belongs to an invited member, that member and all of their devices leave the network, and they will need a new invite code to rejoin.",
} as const;

/** FEAT-013: one device, opened from either table. */
export const DEVICE_DETAIL_STRINGS = {
  TITLE: 'Device details',
  TYPE: 'Type',
  OS_VERSION: 'OS version',
  STATUS: 'Status',
  LAST_HEARTBEAT: 'Last heartbeat',
  BATTERY: 'Battery',
  OWNER: 'Owner',
  OWNER_GUEST: 'Guest — no account',
  OWNER_ACCOUNT: 'A signed-in account',
  NETWORK: 'Network',
  REGISTERED: 'Registered',
  DEVICE_ID: 'Device ID',
  HISTORY_TITLE: 'Alert history',
  HISTORY_EMPTY: 'No alert has been sent to this device on this network.',
  HISTORY_NOTE:
    "Each row is this device's own outcome, not the alert's overall status. Alerts from a network it has since left are not shown.",
  // A frame or a refetch dropped it while the drawer was open (BE-027).
  GONE: 'This device is no longer on your network.',
  LOADING: 'Loading…',
} as const;

/* --- network (FEAT-009) ------------------------------------------------------ */

export const NETWORK_STRINGS = {
  NAV_LABEL: 'WiFi networks',
  SECTION_TITLE: 'WiFi networks',
  INTRO:
    'A network belongs to the account that registered on its router first, and to nobody else: another account on the same router gets a network of its own. Others join yours only with an invite code.',
  UNNAMED: 'Unnamed network',
  ssid: (ssid: string): string => `WiFi name: ${ssid}`,
  routerMacs: (macs: string): string => `Router MAC: ${macs}`,
  NO_ROUTER_MAC: 'Router MAC: not reported',
  // The server's member_count is invited members only; the admin is not counted.
  memberCount: (count: number): string => {
    if (count === 0) {
      return 'No invited members';
    }
    return count === 1 ? '1 invited member' : `${count} invited members`;
  },
  createdOn: (date: string): string => `Set up ${date}`,
  ROLE_ADMIN: 'You administer this network.',
  ROLE_MEMBER: 'You are a member of this network. Only its admin can rename it.',
  NONE_TITLE: 'No network yet',
  NONE_BODY: 'Register a phone with the mobile app on your WiFi to set up a network.',
  RENAME: 'Rename',
  RENAME_TITLE: 'Rename network',
  NAME_LABEL: 'Network name',
  nameLength: `Use 1 to ${NETWORK_NAME_MAX_LENGTH} characters.`,
  MAC_SEPARATOR: ', ',
} as const;

/* --- settings ------------------------------------------------------------------ */

export const SETTINGS_STRINGS = {
  NAV_LABEL: 'Settings sections',
  SECTION_ACCOUNT: 'Account',
  SECTION_PASSWORD: 'Password',
  SECTION_NOTIFICATIONS: 'Notifications',
  SECTION_GUESTS: 'Manage guests',
  SECTION_ABOUT: 'About',
  // Account
  ACCOUNT_TITLE: 'Account',
  DISPLAY_NAME_LABEL: 'Display name',
  DISPLAY_NAME_PLACEHOLDER: 'Your name',
  SAVE_PROFILE: 'Save profile',
  SAVING_PROFILE: 'Saving…',
  PROFILE_SAVED: 'Profile updated.',
  EMAIL_LABEL: 'Email',
  EMAIL_NOTE:
    'This is the address you signed in with, kept locally. The API returns no profile, so it cannot be confirmed or changed here.',
  sessionExpires: (date: string): string => `Session expires ${date}.`,
  // Password
  PASSWORD_TITLE: 'Change password',
  PASSWORD_UPDATED: 'Password updated.',
  CURRENT_PASSWORD: 'Current password',
  NEW_PASSWORD: 'New password',
  CONFIRM_PASSWORD: 'Confirm password',
  PASSWORD_NOTE:
    'The current password is required so that a stolen session token alone cannot lock you out of your own account.',
  UPDATE_PASSWORD: 'Update password',
  UPDATING_PASSWORD: 'Updating…',
  // Notifications
  NOTIFICATIONS_TITLE: 'Notifications',
  NOTIFICATIONS_NAME: 'Notifications',
  NOTIFICATIONS_NOTE: 'When off, your devices are not pushed to at all.',
  SILENT_NAME: 'Alert even on silent mode',
  SILENT_NOTE: 'Play the alert sound even if the device is muted.',
  SOUND_NAME: 'Sound',
  SOUND_NOTE: 'Ring when the app is open.',
  VIBRATION_NAME: 'Vibration',
  VIBRATION_NOTE: 'Vibrate as well as ring.',
  NOTIFICATIONS_FOOTNOTE:
    'These are enforced on the server. A device whose owner has notifications off is not pushed to, whatever any sender’s screen shows. Sound and Vibration apply while the app is open; when it is not, Android plays the alert itself and only its own notification settings can silence it.',
  // Guests
  GUESTS_TITLE: 'Manage guests',
  NO_GUESTS: 'No guest devices on this network.',
  lastHeartbeat: (when: string): string => `Last heartbeat ${when}`,
  GUESTS_NOTE:
    'A guest joined with an invite code and no account. It receives alerts and reports its status, and can do nothing else — it holds a token scoped to its own heartbeat, so it cannot list this network or send an alert. A removed guest cannot come back without a new invite.',
  // About
  ABOUT_TITLE: 'About',
  VERSION: 'Version',
  VERSION_VALUE: 'Phase 1',
} as const;
