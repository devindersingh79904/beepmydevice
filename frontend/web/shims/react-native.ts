/**
 * `react-native-web` plus the native-only exports it lacks, whose absence would
 * be a build error. Aliased from `frontend/web/vite.config.ts`.
 */

export * from 'react-native-web';

/** Always denied: a browser has no BSSID to unlock. */
export const PermissionsAndroid = {
  PERMISSIONS: {
    ACCESS_FINE_LOCATION: 'android.permission.ACCESS_FINE_LOCATION',
    ACCESS_COARSE_LOCATION: 'android.permission.ACCESS_COARSE_LOCATION',
    POST_NOTIFICATIONS: 'android.permission.POST_NOTIFICATIONS',
  },

  RESULTS: {
    GRANTED: 'granted',
    DENIED: 'denied',
    NEVER_ASK_AGAIN: 'never_ask_again',
  },

  request: async (): Promise<string> => 'denied',
  requestMultiple: async (): Promise<Record<string, string>> => ({}),
  check: async (): Promise<boolean> => false,
};
