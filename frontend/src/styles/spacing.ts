/** Spacing, radius and sizes from the design canvas. `s12` is 12pt. */

export const spacing = {
  s2: 2,
  s4: 4,
  s6: 6,
  s8: 8,
  s10: 10,
  s12: 12,
  s14: 14,
  s16: 16,
  s18: 18,
  s20: 20,
  s24: 24,
  s28: 28,
  s32: 32,
  s48: 48,
} as const;

/** Zero corner radius is part of the design contract. */
export const radius = {
  none: 0,
} as const;

/** 2pt separates sections; 1pt separates rows. */
export const borderWidth = {
  hairline: 1,
  rule: 2,
  accentBar: 4,
} as const;

export const sizes = {
  headerHeight: 56,

  splashLogo: 96,
  splashLogoIcon: 52,
  authLogo: 56,
  authLogoIcon: 30,

  avatar: 40,
  avatarLarge: 44,

  /** The canvas says 36; 44pt is the minimum touch target. */
  inputHeight: 44,
  buttonPrimary: 48,
  buttonDialog: 44,
  buttonCard: 40,

  iconXs: 16,
  iconSm: 18,
  iconMd: 20,
  iconLg: 28,
  iconXl: 36,
  iconEmpty: 48,

  deviceTile: 72,

  settingsRow: 52,
  settingsRowTall: 56,

  checkbox: 20,

  toggleWidth: 44,
  toggleHeight: 24,
  toggleKnob: 18,
  toggleKnobInset: 3,
  toggleKnobTravel: 23,

  batteryBar: 8,
  dialogMaxWidth: 340,
  bannerTop: 110,
  toastBottom: 44,

  skeletonTitle: 16,
  skeletonMeta: 12,
  skeletonButton: 40,
  spinner: 22,
} as const;

export const ratios = {
  dialogWidth: '82%',
  skeletonTitleWidth: '55%',
  skeletonMetaWidth: '35%',
  full: '100%',
} as const;
