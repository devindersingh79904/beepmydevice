import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Linking,
  NativeModules,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import {
  AuthorizationStatus,
  requestPermission,
} from '@react-native-firebase/messaging';
import {NetworkInfo} from 'react-native-network-info';

import {API_ROUTES, STORAGE_KEYS} from '../src/utils/constants';

jest.mock('../src/services/api', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  remove: jest.fn(),
  getPaginated: jest.fn(),
}));

const api = require('../src/services/api') as {
  get: jest.Mock;
  post: jest.Mock;
  put: jest.Mock;
  remove: jest.Mock;
  getPaginated: jest.Mock;
};
const deviceService =
  require('../src/services/device') as typeof import('../src/services/device');
const notificationService =
  require('../src/services/notification') as typeof import('../src/services/notification');
const credentials =
  require('../src/utils/credentials') as typeof import('../src/utils/credentials');

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

describe('device service', () => {
  it('registers an owned device and stores its ID', async () => {
    api.post.mockResolvedValue({
      device_id: 'device-1',
      is_guest: false,
      device_token: null,
    });

    const result = await deviceService.registerDevice({
      device_name: 'Pixel 8',
      device_type: 'android',
      push_token: 'push-token',
      wifi_mac: '00:1A:2B:3C:4D:5E',
    });

    expect(result.device_id).toBe('device-1');
    expect(api.post).toHaveBeenCalledWith(
      API_ROUTES.DEVICE_REGISTER,
      expect.objectContaining({device_name: 'Pixel 8'}),
    );
    await expect(
      AsyncStorage.getItem(STORAGE_KEYS.DEVICE_ID),
    ).resolves.toContain('device-1');
  });

  it('stores the device token a guest registration returns', async () => {
    api.post.mockResolvedValue({
      device_id: 'device-2',
      is_guest: true,
      device_token: 'device-jwt',
    });

    await deviceService.registerDevice({
      device_name: 'Visitor',
      device_type: 'ios',
      push_token: 'push-token',
      wifi_mac: '00:1A:2B:3C:4D:5E',
    });

    await expect(credentials.getDeviceToken()).resolves.toBe('device-jwt');
  });

  it('never lets a late guest response replace a signed-in session (FE-002)', async () => {
    // The user signed in while the guest registration was still out.
    await credentials.saveSessionTokens({
      token: 'user-jwt',
      expires_at: '2099-01-01T00:00:00Z',
      refresh_token: 'refresh',
      refresh_expires_at: '2099-01-01T00:00:00Z',
    });
    api.post.mockResolvedValue({
      device_id: 'device-2',
      is_guest: true,
      device_token: 'device-jwt',
    });

    await deviceService.registerDevice({
      device_name: 'Visitor',
      device_type: 'android',
      push_token: 'push-token',
      wifi_mac: '00:1A:2B:3C:4D:5E',
    });

    await expect(credentials.getAccessToken()).resolves.toBe('user-jwt');
    await expect(credentials.getDeviceToken()).resolves.toBe('device-jwt');
  });

  it('routes list, heartbeat and removal to their routes', async () => {
    api.getPaginated.mockResolvedValue({items: [], pagination: {}});
    api.get.mockResolvedValue({device_id: 'device-1'});
    api.put.mockResolvedValue({});
    api.remove.mockResolvedValue(undefined);

    await deviceService.listDevices({page: 1});
    await deviceService.sendHeartbeat('device-1', {
      battery_level: 80,
      wifi_mac: '00:1A:2B:3C:4D:5E',
    });
    await deviceService.removeDevice('device-1');

    expect(api.getPaginated).toHaveBeenCalledWith(API_ROUTES.DEVICE_LIST, {
      page: 1,
    });
    expect(api.put).toHaveBeenCalledWith(
      API_ROUTES.DEVICE_HEARTBEAT('device-1'),
      expect.objectContaining({battery_level: 80}),
    );
    expect(api.remove).toHaveBeenCalledWith(
      API_ROUTES.DEVICE_DETAIL('device-1'),
    );
  });

  it('detects the platform it is running on', () => {
    Platform.OS = 'ios';
    expect(deviceService.detectDeviceType()).toBe('ios');

    Platform.OS = 'android';
    expect(deviceService.detectDeviceType()).toBe('android');
  });

  it('reads the SSID for display', async () => {
    Platform.OS = 'ios';
    jest.spyOn(NetworkInfo, 'getSSID').mockResolvedValue('Home-WiFi');

    await expect(deviceService.getWifiNetworkName()).resolves.toBe('Home-WiFi');
  });

  it('returns null when the SSID is unavailable', async () => {
    Platform.OS = 'ios';
    jest.spyOn(NetworkInfo, 'getSSID').mockResolvedValue(null);

    await expect(deviceService.getWifiNetworkName()).resolves.toBeNull();
  });

  it("treats Android's hidden SSID as unavailable", async () => {
    Platform.OS = 'ios';
    jest.spyOn(NetworkInfo, 'getSSID').mockResolvedValue('<unknown ssid>');

    await expect(deviceService.getWifiNetworkName()).resolves.toBeNull();
  });

  it('reads and normalises the BSSID', async () => {
    Platform.OS = 'ios';
    jest.spyOn(NetworkInfo, 'getBSSID').mockResolvedValue('00:1a:2b:3c:4d:5e');

    await expect(deviceService.getWifiMacAddress()).resolves.toBe(
      '00:1A:2B:3C:4D:5E',
    );
  });

  it('treats the placeholder BSSID as unreadable', async () => {
    // Android reports this with location services off.
    Platform.OS = 'ios';
    jest.spyOn(NetworkInfo, 'getBSSID').mockResolvedValue('02:00:00:00:00:00');

    await expect(deviceService.getWifiMacAddress()).resolves.toBeNull();
  });
});

describe('notification service', () => {
  it('returns the FCM push token on Android', async () => {
    Platform.OS = 'android';
    await expect(notificationService.getPushToken()).resolves.toBe(
      'push-token',
    );
  });

  it('registers for remote messages and returns the APNs token on iOS', async () => {
    Platform.OS = 'ios';
    await expect(notificationService.getPushToken()).resolves.toBe(
      'apns-token',
    );
  });

  it('reports denied on iOS when the user declines', async () => {
    Platform.OS = 'ios';
    jest
      .mocked(requestPermission)
      .mockResolvedValueOnce(AuthorizationStatus.DENIED);

    await expect(
      notificationService.requestNotificationPermission(),
    ).resolves.toBe('denied');
  });

  describe('on Android 13+', () => {
    beforeEach(() => {
      Platform.OS = 'android';
      Object.defineProperty(Platform, 'Version', {
        value: 34,
        configurable: true,
      });
    });

    it('is granted only with the permission, the app switch and the channels on', async () => {
      jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);

      await expect(notificationService.getNotificationStatus()).resolves.toBe(
        'granted',
      );
    });

    it('is blocked when the alert channel is turned off', async () => {
      jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
      jest
        .mocked(NativeModules.NotificationStatus.getStatus)
        .mockResolvedValueOnce({
          notificationsEnabled: true,
          alertChannelsEnabled: false,
        });

      await expect(notificationService.getNotificationStatus()).resolves.toBe(
        'blocked',
      );
    });

    it('is denied without the permission, and checking never asks', async () => {
      jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
      const request = jest.spyOn(PermissionsAndroid, 'request');

      await expect(notificationService.getNotificationStatus()).resolves.toBe(
        'denied',
      );
      expect(request).not.toHaveBeenCalled();
    });

    it('is blocked after never-ask-again', async () => {
      jest
        .spyOn(PermissionsAndroid, 'request')
        .mockResolvedValue(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);

      await expect(
        notificationService.requestNotificationPermission(),
      ).resolves.toBe('blocked');
    });

    it("opens this app's notification settings", async () => {
      const sendIntent = jest
        .spyOn(Linking, 'sendIntent')
        .mockResolvedValue(undefined);

      await notificationService.openNotificationSettings();

      expect(sendIntent).toHaveBeenCalledWith(
        'android.settings.APP_NOTIFICATION_SETTINGS',
        [
          {
            key: 'android.provider.extra.APP_PACKAGE',
            value: 'com.beepmydevice',
          },
        ],
      );
    });
  });

  it('starts and stops listening without throwing', () => {
    expect(() => {
      notificationService.startListening();
      notificationService.stopListening();
    }).not.toThrow();
  });

  it('registers a token-refresh callback', () => {
    const unsubscribe = notificationService.onTokenRefresh(jest.fn());

    expect(typeof unsubscribe).toBe('function');
  });
});

describe('minimum app version (PLAY-045)', () => {
  const appVersion =
    require('../src/services/appVersion') as typeof import('../src/services/appVersion');
  const register = (minAppVersion?: string | null): Promise<unknown> => {
    api.post.mockResolvedValue({
      device_id: 'device-1',
      is_guest: false,
      device_token: null,
      network_name: null,
      status: 'ONLINE',
      ...(minAppVersion === undefined ? {} : {min_app_version: minAppVersion}),
    });
    return deviceService.registerDevice({
      device_name: 'Pixel 8',
      device_type: 'android',
      push_token: 'push-token',
      wifi_mac: '00:1A:2B:3C:4D:5E',
    });
  };

  afterEach(() => appVersion.recordMinimumVersion('0.0.0'));

  it('asks for an update when the server needs a newer app', async () => {
    const heard: boolean[] = [];
    const unsubscribe = appVersion.onUpdateRequiredChange(required =>
      heard.push(required),
    );

    await register('99.0.0');

    expect(appVersion.isUpdateRequired()).toBe(true);
    expect(heard).toEqual([true]);
    unsubscribe();
  });

  it('tolerates a server that sends no minimum, or an unreadable one', async () => {
    await register();
    expect(appVersion.isUpdateRequired()).toBe(false);
    await register(null);
    expect(appVersion.isUpdateRequired()).toBe(false);
    await register('soon');
    expect(appVersion.isUpdateRequired()).toBe(false);
  });

  it('stops asking once the minimum is met', async () => {
    await register('99.0.0');
    await register('1.0.0');
    expect(appVersion.isUpdateRequired()).toBe(false);
  });

  it('opens the Play listing, falling back to the web page', async () => {
    Platform.OS = 'android';
    const openURL = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValueOnce(new Error('no Play Store'))
      .mockResolvedValueOnce(true);

    await appVersion.openStoreListing();

    expect(openURL).toHaveBeenNthCalledWith(
      1,
      'market://details?id=com.beepmydevice',
    );
    expect(openURL).toHaveBeenNthCalledWith(
      2,
      'https://play.google.com/store/apps/details?id=com.beepmydevice',
    );
    Platform.OS = 'ios';
  });
});
