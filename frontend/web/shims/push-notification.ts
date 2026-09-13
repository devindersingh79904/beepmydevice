/** `react-native-push-notification` on the web: a deliberate no-op. */

const PushNotification = {
  configure: (): void => undefined,
  createChannel: (_channel: unknown, callback?: (created: boolean) => void): void => {
    callback?.(false);
  },
  localNotification: (): void => undefined,
  cancelAllLocalNotifications: (): void => undefined,
  removeAllDeliveredNotifications: (): void => undefined,
  requestPermissions: async (): Promise<{alert: boolean; badge: boolean; sound: boolean}> => ({
    alert: false,
    badge: false,
    sound: false,
  }),
};

/** Kept so call sites compile unchanged. */
export const Importance = {
  DEFAULT: 3,
  HIGH: 4,
  LOW: 2,
  MAX: 5,
  MIN: 1,
  NONE: 0,
} as const;

export default PushNotification;
