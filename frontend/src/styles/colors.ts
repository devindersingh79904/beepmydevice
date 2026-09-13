/**
 * Modernist palette: monochrome plus one accent. Must match
 * `web/src/styles/tokens.css` (enforced by its tokens.test.ts). The accent is
 * the canvas's OKLCH ramp as hex, since React Native has no `oklch()`.
 */

const neutral = {
  neutral100: '#F8F4F4',
  neutral200: '#EAE7E7',
  neutral300: '#D7D3D3',
  neutral400: '#BAB6B6',
  neutral500: '#9B9797',
  neutral600: '#7D7979',
  neutral700: '#605D5D',
  neutral800: '#444141',
  neutral900: '#2D2B2B',
} as const;

const accent = {
  accent100: '#D7EAFF',
  accent200: '#B6D7FF',
  accent300: '#87BAFD',
  accent400: '#4693F1',
  accent500: '#006EDC',
  accent600: '#005ABA',
  accent700: '#004A9C',
  accent800: '#003977',
  accent900: '#012854',
} as const;

export const colors = {
  ...neutral,
  ...accent,

  // --- Ground ---------------------------------------------------------------
  background: '#F3F2F2',
  surface: '#EAE9E9',
  divider: '#9F9D9D',
  scrim: 'rgba(32, 30, 29, 0.5)',

  // --- Text -----------------------------------------------------------------
  textPrimary: '#201E1D',
  textSecondary: neutral.neutral600,
  textTertiary: neutral.neutral700,
  textDisabled: neutral.neutral500,
  textInverse: '#F3F2F2',

  // --- Action ---------------------------------------------------------------
  primary: accent.accent500,
  primaryDark: accent.accent600,
  primaryDarker: accent.accent700,
  primaryLight: accent.accent100,

  // --- Device status --------------------------------------------------------
  statusOnlineText: accent.accent700,
  statusOnlineBackground: accent.accent100,
  statusOnlineBorder: accent.accent300,

  statusOfflineText: neutral.neutral600,
  statusOfflineBackground: neutral.neutral200,
  statusOfflineBorder: neutral.neutral400,

  // UNKNOWN is not in the canvas; heavier than OFFLINE without a new hue.
  statusUnknownText: neutral.neutral900,
  statusUnknownBackground: neutral.neutral300,
  statusUnknownBorder: neutral.neutral700,

  // --- Guest ----------------------------------------------------------------
  guestText: accent.accent800,
  guestBackground: accent.accent100,
  guestBorder: accent.accent300,

  // --- Battery --------------------------------------------------------------
  batteryLow: accent.accent500,
  batteryNormal: '#201E1D',
  batteryTrack: neutral.neutral300,

  // --- Feedback -------------------------------------------------------------
  error: accent.accent500,
  errorText: accent.accent700,
  errorBackground: accent.accent100,
  errorBorder: accent.accent300,
  success: neutral.neutral700,
  successIcon: accent.accent300,
  infoIcon: neutral.neutral400,

  // --- Controls -------------------------------------------------------------
  toggleOn: accent.accent500,
  toggleOff: neutral.neutral400,
  border: neutral.neutral300,
  skeleton: neutral.neutral300,

  transparent: 'transparent',
} as const;

export type ColorName = keyof typeof colors;
