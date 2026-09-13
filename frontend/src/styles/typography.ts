/** Type scale from the design canvas. Spread a named style; never compose one. */

import type {TextStyle} from 'react-native';

/** Static Archivo faces in `assets/fonts/`; false falls back to the system font. */
const ARCHIVO_BUNDLED = true;

/** Only for the system-font fallback; on a bundled face it would double-bold. */
export const fontWeight = {
  regular: '400',
  semibold: '600',
  bold: '700',
} as const satisfies Record<string, TextStyle['fontWeight']>;

/** Prefer the composed styles below. */
export const fontSize = {
  badge: 11,
  caption: 12,
  small: 13,
  body: 14,
  bodyLarge: 15,
  cardTitle: 16,
  sectionTitle: 17,
  screenTitle: 18,
  dialogTitle: 20,
  authTitle: 28,
  displayTitle: 34,
} as const;

const heading = (
  ARCHIVO_BUNDLED ? {fontFamily: 'Archivo-Bold'} : {fontWeight: fontWeight.bold}
) as TextStyle;

const body = (
  ARCHIVO_BUNDLED
    ? {fontFamily: 'Archivo-Regular'}
    : {fontWeight: fontWeight.regular}
) as TextStyle;

const semibold = (
  ARCHIVO_BUNDLED
    ? {fontFamily: 'Archivo-SemiBold'}
    : {fontWeight: fontWeight.semibold}
) as TextStyle;

const TIGHT_TRACKING = -0.5;
const BADGE_TRACKING = 0.5;
const LABEL_TRACKING = 1;
const BODY_LINE_HEIGHT = 20;
const LARGE_LINE_HEIGHT = 22;
/** 1.6 on 15pt, per the canvas. */
const PROSE_LINE_HEIGHT = 24;

export const typography = {
  displayTitle: {
    ...heading,
    fontSize: fontSize.displayTitle,
    letterSpacing: TIGHT_TRACKING,
  },
  authTitle: {
    ...heading,
    fontSize: fontSize.authTitle,
    letterSpacing: TIGHT_TRACKING,
  },
  /** Modal headings and the device name on the detail screen. */
  dialogTitle: {...heading, fontSize: fontSize.dialogTitle},
  screenTitle: {...heading, fontSize: fontSize.screenTitle},
  sectionTitle: {...heading, fontSize: fontSize.sectionTitle},
  cardTitle: {...heading, fontSize: fontSize.cardTitle},
  listTitle: {...heading, fontSize: fontSize.bodyLarge},

  /** All-caps rule label: STATUS, BATTERY, ACCOUNT. */
  sectionLabel: {
    ...heading,
    fontSize: fontSize.caption,
    letterSpacing: LABEL_TRACKING,
  },
  /** Badge text: ONLINE, GUEST. */
  badge: {
    ...heading,
    fontSize: fontSize.badge,
    letterSpacing: BADGE_TRACKING,
  },

  bodyLarge: {
    ...body,
    fontSize: fontSize.bodyLarge,
    lineHeight: LARGE_LINE_HEIGHT,
  },
  body: {...body, fontSize: fontSize.body, lineHeight: BODY_LINE_HEIGHT},
  /** Long-form reading (the privacy policy); looser leading than `bodyLarge`. */
  prose: {
    ...body,
    fontSize: fontSize.bodyLarge,
    lineHeight: PROSE_LINE_HEIGHT,
  },
  small: {...body, fontSize: fontSize.small},
  caption: {...body, fontSize: fontSize.caption},
  micro: {...body, fontSize: fontSize.badge},

  bodyStrong: {
    ...semibold,
    fontSize: fontSize.body,
  },
  captionStrong: {
    ...semibold,
    fontSize: fontSize.caption,
  },
  smallStrong: {
    ...semibold,
    fontSize: fontSize.small,
  },
  button: {...heading, fontSize: fontSize.body},
} as const satisfies Record<string, TextStyle>;
