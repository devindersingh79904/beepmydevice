/** `react-native-device-info` on the web. */

const UNKNOWN_BATTERY = -1;

interface BatteryManager {
  level: number;
}

interface NavigatorWithBattery extends Navigator {
  getBattery?: () => Promise<BatteryManager>;
}

export const DeviceInfo = {
  /** A page cannot read the machine's name, so the browser's stands in. */
  getDeviceName: async (): Promise<string> => {
    const agent = navigator.userAgent;
    if (agent.includes('Firefox/')) {
      return 'Firefox';
    }
    if (agent.includes('Edg/')) {
      return 'Edge';
    }
    if (agent.includes('Chrome/')) {
      return 'Chrome';
    }
    if (agent.includes('Safari/')) {
      return 'Safari';
    }
    return 'Browser';
  },

  getSystemVersion: async (): Promise<string> => {
    const platform = (navigator as Navigator & {userAgentData?: {platform?: string}})
      .userAgentData?.platform;
    return platform ?? navigator.platform ?? 'web';
  },

  /** 0–1, or -1 (as the native library reports unknown) outside Chromium. */
  getBatteryLevel: async (): Promise<number> => {
    const getBattery = (navigator as NavigatorWithBattery).getBattery;
    if (typeof getBattery !== 'function') {
      return UNKNOWN_BATTERY;
    }
    try {
      const battery = await getBattery.call(navigator);
      return battery.level;
    } catch {
      return UNKNOWN_BATTERY;
    }
  },
};

export default DeviceInfo;
