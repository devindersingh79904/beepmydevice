import React from 'react';
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';

import {useDeviceRegistration} from '../src/hooks/useDeviceRegistration';
import {usePushNotifications} from '../src/hooks/usePushNotifications';
import {useToast} from '../src/hooks/useToast';
import {RootNavigator} from '../src/navigation/RootNavigator';
import {HEARTBEAT_INTERVAL_MS, STORAGE_KEYS} from '../src/utils/constants';
import {TERMS_VERSION} from '../src/constants/legal';
import {SPLASH_STRINGS} from '../src/constants/strings';

jest.mock('../src/services/auth');
jest.mock('../src/services/device');
jest.mock('../src/services/alert');
jest.mock('../src/services/websocket');
jest.mock('../src/services/notification');

jest.mock('@react-navigation/native', () => ({
  NavigationContainer: ({children}: {children: React.ReactNode}) => children,
  useNavigation: () => ({
    navigate: jest.fn(),
    popTo: jest.fn(),
    goBack: jest.fn(),
  }),
  useRoute: () => ({params: {}}),
}));

// The stacks are stubbed: RootNavigator only chooses between them.
jest.mock('../src/navigation/AuthNavigator', () => {
  const {Text} = require('react-native');
  const ReactModule = require('react');
  return {
    AuthNavigator: () => ReactModule.createElement(Text, null, 'AUTH STACK'),
  };
});

jest.mock('../src/navigation/AppNavigator', () => {
  const {Text} = require('react-native');
  const ReactModule = require('react');
  return {
    AppNavigator: () => ReactModule.createElement(Text, null, 'APP STACK'),
  };
});

jest.mock('../src/navigation/ConsentNavigator', () => {
  const {Text} = require('react-native');
  const ReactModule = require('react');
  return {
    ConsentNavigator: ({step}: {step: string}) =>
      ReactModule.createElement(Text, null, `CONSENT ${step}`),
  };
});

jest.mock('../src/hooks/useConsent');
const useConsentMock = require('../src/hooks/useConsent') as {
  useConsent: jest.Mock;
};

const authService = require('../src/services/auth') as jest.Mocked<
  typeof import('../src/services/auth')
>;
const deviceService = require('../src/services/device') as jest.Mocked<
  typeof import('../src/services/device')
>;
const notificationService =
  require('../src/services/notification') as jest.Mocked<
    typeof import('../src/services/notification')
  >;
const websocketService = require('../src/services/websocket') as jest.Mocked<
  typeof import('../src/services/websocket')
>;

jest.mock('../src/hooks/useAuth');
const useAuthMock = require('../src/hooks/useAuth') as {useAuth: jest.Mock};

/** What useConsent returns, with every callback a resolving mock. */
function consentState(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    isReady: true,
    hasAcceptedTerms: true,
    hasStaleTerms: false,
    isTermsDeferred: false,
    acceptTerms: jest.fn(async () => undefined),
    deferTerms: jest.fn(),
    locationDisclosure: 'accepted',
    ...overrides,
  };
}

const STALE_ACCOUNT = {
  user_id: 'u1',
  email: 'dev@example.com',
  created_at: '',
  terms_version: '2000-01-01',
};

beforeEach(() => {
  jest.clearAllMocks();
  useConsentMock.useConsent.mockReturnValue(consentState());
  authService.getStoredToken.mockResolvedValue(null);
  authService.getStoredUser.mockResolvedValue(null);
  deviceService.getWifiMacAddress.mockResolvedValue('00:1A:2B:3C:4D:5E');
  deviceService.getWifiNetworkName.mockResolvedValue('Home-WiFi');
  deviceService.getBatteryLevel.mockResolvedValue(80);
  deviceService.registerDevice.mockResolvedValue({
    device_id: 'device-1',
    is_guest: false,
    device_token: null,
    network_name: 'Home-WiFi',
    status: 'ONLINE',
  });
  deviceService.detectDeviceType.mockReturnValue('android');
  deviceService.sendHeartbeat.mockResolvedValue(undefined);
  notificationService.getNotificationStatus.mockResolvedValue('granted');
  notificationService.requestNotificationPermission.mockResolvedValue(
    'granted',
  );
  notificationService.getPushToken.mockResolvedValue('push-token');
  deviceService.getLocationPermission.mockResolvedValue('granted');
  notificationService.onTokenRefresh.mockReturnValue(jest.fn());
  notificationService.getDeliveryChecks.mockResolvedValue(null);
  websocketService.onStatusUpdate.mockReturnValue(jest.fn());
  websocketService.onConnectionChange.mockReturnValue(jest.fn());
});

describe('useToast', () => {
  it('shows one toast at a time and dismisses it', () => {
    const {result} = renderHook(() => useToast());

    act(() => result.current.showToast('success', 'Device alert sent!'));
    expect(result.current.toast?.text).toBe('Device alert sent!');

    act(() => result.current.showToast('info', 'Device is offline'));
    expect(result.current.toast?.text).toBe('Device is offline');

    act(() => result.current.dismissToast());
    expect(result.current.toast).toBeNull();
  });
});

describe('usePushNotifications', () => {
  // The answers it stores belong to the install, so no test may see another's.
  const clearStorage = (): Promise<void> =>
    require('@react-native-async-storage/async-storage').default.clear();
  beforeEach(clearStorage);
  afterEach(clearStorage);

  it('asks for nothing and fetches no token before consent', async () => {
    const {result} = renderHook(() => usePushNotifications(false, null));

    await act(async () => undefined);
    expect(notificationService.getNotificationStatus).not.toHaveBeenCalled();
    expect(notificationService.getPushToken).not.toHaveBeenCalled();
    expect(result.current.pushToken).toBeNull();
  });

  it('reports the token once granted, and listens while it has one', async () => {
    const {result} = renderHook(() => usePushNotifications(true, null));

    await waitFor(() => expect(result.current.pushToken).toBe('push-token'));
    expect(result.current.status).toBe('granted');
    expect(notificationService.startListening).toHaveBeenCalled();
  });

  it('explains before the first request, then asks once', async () => {
    notificationService.getNotificationStatus.mockResolvedValue('denied');
    notificationService.requestNotificationPermission.mockResolvedValue(
      'denied',
    );

    const {result} = renderHook(() => usePushNotifications(true, null));

    await waitFor(() => expect(result.current.needsPrePrompt).toBe(true));
    expect(result.current.isReady).toBe(false);
    expect(
      notificationService.requestNotificationPermission,
    ).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.answerPrePrompt(true);
    });

    expect(result.current.needsPrePrompt).toBe(false);
    expect(result.current.isReady).toBe(true);
    expect(result.current.status).toBe('denied');
    expect(
      notificationService.requestNotificationPermission,
    ).toHaveBeenCalledTimes(1);
    expect(notificationService.startListening).not.toHaveBeenCalled();
  });

  it('asks nothing when the explanation is put off', async () => {
    notificationService.getNotificationStatus.mockResolvedValue('denied');

    const {result} = renderHook(() => usePushNotifications(true, null));
    await waitFor(() => expect(result.current.needsPrePrompt).toBe(true));

    await act(async () => {
      await result.current.answerPrePrompt(false);
    });

    expect(result.current.status).toBe('denied');
    expect(result.current.isReady).toBe(true);
    expect(
      notificationService.requestNotificationPermission,
    ).not.toHaveBeenCalled();
  });

  it('keeps a blocked answer across rechecks until granted (PLAY-049)', async () => {
    const {AppState} = require('react-native');
    let onChange: (state: string) => void = () => undefined;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type: unknown, listener: unknown) => {
        onChange = listener as (state: string) => void;
        return {remove: jest.fn()};
      });
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(STORAGE_KEYS.NOTIFICATIONS_ASKED, 'true');
    notificationService.getNotificationStatus.mockResolvedValue('denied');
    notificationService.requestNotificationPermission.mockResolvedValue(
      'blocked',
    );

    const {result, unmount} = renderHook(() => usePushNotifications(true, null));
    await waitFor(() => expect(result.current.status).toBe('denied'));
    await act(async () => {
      await result.current.fixNotifications();
    });
    // The recheck after the dialog sees only "not granted".
    await act(async () => onChange('active'));

    expect(result.current.status).toBe('blocked');
    unmount();

    // And on the next launch: the first tap opens the settings.
    const relaunched = renderHook(() => usePushNotifications(true, null));
    await waitFor(() =>
      expect(relaunched.result.current.status).toBe('blocked'),
    );
    await act(async () => {
      await relaunched.result.current.fixNotifications();
    });
    expect(notificationService.openNotificationSettings).toHaveBeenCalled();

    // Granted in the settings: blocked is forgotten.
    notificationService.getNotificationStatus.mockResolvedValue('granted');
    await act(async () => onChange('active'));
    notificationService.getNotificationStatus.mockResolvedValue('denied');
    await act(async () => onChange('active'));
    expect(relaunched.result.current.status).toBe('denied');
  });

  it('opens the system settings when only they can help', async () => {
    notificationService.getNotificationStatus.mockResolvedValue('blocked');

    const {result} = renderHook(() => usePushNotifications(true, null));
    await waitFor(() => expect(result.current.status).toBe('blocked'));

    await act(async () => {
      await result.current.fixNotifications();
    });
    expect(notificationService.openNotificationSettings).toHaveBeenCalled();
  });

  it('re-checks on return to the foreground and sends the new token', async () => {
    const {AppState} = require('react-native');
    let onChange: (state: string) => void = () => undefined;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type: unknown, listener: unknown) => {
        onChange = listener as (state: string) => void;
        return {remove: jest.fn()};
      });
    notificationService.getNotificationStatus.mockResolvedValue('blocked');

    const {result} = renderHook(() => usePushNotifications(true, null));
    await waitFor(() => expect(result.current.status).toBe('blocked'));
    expect(result.current.pushToken).toBeNull();

    // The user turned notifications on in the settings and came back.
    notificationService.getNotificationStatus.mockResolvedValue('granted');
    await act(async () => onChange('active'));

    await waitFor(() => expect(result.current.pushToken).toBe('push-token'));
    expect(result.current.status).toBe('granted');
  });
});

describe('usePushNotifications: sign-out and delivery (REL-014, REL-015)', () => {
  it('replaces the push token when the account signs out', async () => {
    const {result, rerender} = renderHook(
      ({userId}: {userId: string | null}) => usePushNotifications(true, userId),
      {initialProps: {userId: 'user-1' as string | null}},
    );
    await waitFor(() => expect(result.current.pushToken).toBe('push-token'));
    notificationService.getPushToken.mockResolvedValue('fresh-token');

    rerender({userId: null});

    await waitFor(() => expect(result.current.pushToken).toBe('fresh-token'));
    expect(notificationService.deletePushToken).toHaveBeenCalledTimes(1);
  });

  it('keeps the token when a session is restored or begins', async () => {
    const {result, rerender} = renderHook(
      ({userId}: {userId: string | null}) => usePushNotifications(true, userId),
      {initialProps: {userId: null as string | null}},
    );
    await waitFor(() => expect(result.current.pushToken).toBe('push-token'));

    rerender({userId: 'user-1'});
    await act(async () => undefined);

    expect(notificationService.deletePushToken).not.toHaveBeenCalled();
  });

  it('stops a ringing alert and rechecks delivery on return to the app', async () => {
    const {AppState, NativeModules} = require('react-native');
    let onChange: (state: string) => void = () => undefined;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type: unknown, listener: unknown) => {
        onChange = listener as (state: string) => void;
        return {remove: jest.fn()};
      });
    const {result} = renderHook(() => usePushNotifications(true, null));
    await waitFor(() => expect(result.current.status).toBe('granted'));
    notificationService.getDeliveryChecks.mockResolvedValue({
      mayBePausedWhenUnused: true,
      hasDndAccess: false,
    });

    await act(async () => onChange('active'));

    expect(NativeModules.AlertAlarm.stop).toHaveBeenCalled();
    expect(result.current.deliveryChecks).toEqual({
      mayBePausedWhenUnused: true,
      hasDndAccess: false,
    });
  });
});

describe('useDeviceRegistration', () => {
  it('skips beats while offline and registers again on reconnecting (FEAT-016)', async () => {
    const NetInfo = jest.requireMock('@react-native-community/netinfo') as {
      addEventListener: jest.Mock;
    };
    const {ConnectivityProvider} =
      require('../src/context/ConnectivityContext') as typeof import('../src/context/ConnectivityContext');
    const network = (state: object): void => {
      const calls = NetInfo.addEventListener.mock.calls;
      (calls[calls.length - 1][0] as (value: object) => void)(state);
    };
    jest.useFakeTimers();
    const {result} = renderHook(
      () => useDeviceRegistration('push-token', true, 'user-1', true, true),
      {
        wrapper: ({children}) => (
          <ConnectivityProvider>{children}</ConnectivityProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));

    await act(async () => network({isConnected: false}));
    deviceService.sendHeartbeat.mockClear();
    deviceService.registerDevice.mockClear();
    await act(async () => {
      jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 2);
    });
    expect(deviceService.sendHeartbeat).not.toHaveBeenCalled();

    await act(async () => network({isConnected: true}));
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(1),
    );
    jest.useRealTimers();
  });

  it('keeps beating while connected though reachability says no (FEAT-016)', async () => {
    const NetInfo = jest.requireMock('@react-native-community/netinfo') as {
      addEventListener: jest.Mock;
    };
    const {ConnectivityProvider} =
      require('../src/context/ConnectivityContext') as typeof import('../src/context/ConnectivityContext');
    jest.useFakeTimers();
    const {result} = renderHook(
      () => useDeviceRegistration('push-token', true, 'user-1', true, true),
      {
        wrapper: ({children}) => (
          <ConnectivityProvider>{children}</ConnectivityProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));

    // Android's VALIDATED check failed, but the API is still reachable.
    const calls = NetInfo.addEventListener.mock.calls;
    await act(async () =>
      (calls[calls.length - 1][0] as (value: object) => void)({
        isConnected: true,
        isInternetReachable: false,
      }),
    );
    deviceService.sendHeartbeat.mockClear();
    await act(async () => {
      jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    });

    expect(deviceService.sendHeartbeat).toHaveBeenCalled();
    jest.useRealTimers();
  });

  it.each([
    [true, true],
    [false, false],
    [undefined, null],
  ])(
    'reports is_network_admin %p from registration as %p (FE-014)',
    async (flag, expected) => {
      deviceService.registerDevice.mockResolvedValue({
        device_id: 'device-1',
        is_guest: false,
        device_token: null,
        network_name: 'Home-WiFi',
        status: 'ONLINE',
        ...(flag === undefined ? {} : {is_network_admin: flag}),
      });
      const {result} = renderHook(() =>
        useDeviceRegistration('push-token', true, 'user-1', true, true),
      );

      await waitFor(() => expect(result.current.deviceId).toBe('device-1'));
      expect(result.current.isNetworkAdmin).toBe(expected);
    },
  );

  it('registers this device and starts heartbeating', async () => {
    jest.useFakeTimers();

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );

    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));
    expect(deviceService.registerDevice).toHaveBeenCalledWith(
      expect.objectContaining({
        device_type: 'android',
        wifi_mac: '00:1A:2B:3C:4D:5E',
        // Survives a reinstall, unlike the push token.
        install_id: 'test-install-id',
      }),
    );

    await act(async () => {
      jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    });
    expect(deviceService.sendHeartbeat).toHaveBeenCalled();

    jest.useRealTimers();
  });

  it('re-registers when the WiFi underneath it changes', async () => {
    jest.useFakeTimers();

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );
    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));
    expect(deviceService.registerDevice).toHaveBeenCalledTimes(1);

    // The same router's other radio, with its own BSSID.
    deviceService.getWifiMacAddress.mockResolvedValue('00:1A:2B:3C:4D:5F');

    await act(async () => {
      jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    });

    expect(deviceService.registerDevice).toHaveBeenCalledTimes(2);
    expect(deviceService.registerDevice).toHaveBeenLastCalledWith(
      expect.objectContaining({wifi_mac: '00:1A:2B:3C:4D:5F'}),
    );

    jest.useRealTimers();
  });

  it('retries a registration that failed at launch', async () => {
    jest.useFakeTimers();
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('device-1'),
    );
    deviceService.registerDevice.mockRejectedValueOnce([
      {code: 'SYS_001', message: 'offline'},
    ]);

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );
    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(1),
    );

    await act(async () => {
      jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    });

    expect(deviceService.registerDevice).toHaveBeenCalledTimes(2);

    jest.useRealTimers();
  });

  it('keeps heartbeating while the WiFi stays the same', async () => {
    jest.useFakeTimers();

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );
    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));

    await act(async () => {
      jest.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 2);
    });

    // One registration, not one per beat.
    expect(deviceService.registerDevice).toHaveBeenCalledTimes(1);
    expect(deviceService.sendHeartbeat).toHaveBeenCalled();

    jest.useRealTimers();
  });

  it('asks a removed guest for an invite and forgets its row', async () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('guest-row'),
    );
    deviceService.registerDevice.mockRejectedValueOnce([
      {code: 'INVITE_002', message: 'needs an invite', field: 'invite_code'},
    ]);

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, null, true, true),
    );

    await waitFor(() => expect(result.current.needsInvite).toBe(true));
    expect(result.current.deviceId).toBeNull();
    await expect(
      AsyncStorage.getItem(STORAGE_KEYS.DEVICE_ID),
    ).resolves.toBeNull();
  });

  it('joins with an invite code, the only way a signed-out phone registers', async () => {
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, null, true, true),
    );
    await act(async () => undefined);
    expect(deviceService.registerDevice).not.toHaveBeenCalled();
    deviceService.registerDevice.mockResolvedValueOnce({
      device_id: 'guest-1',
      is_guest: true,
      device_token: 'device-token',
      network_name: 'Friends-WiFi',
      status: 'ONLINE',
    });

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.joinWithCode(' ABCDE-FGHJK ');
    });

    expect(deviceService.registerDevice).toHaveBeenLastCalledWith(
      expect.objectContaining({invite_code: 'ABCDE-FGHJK'}),
    );
    expect(outcome).toEqual({
      kind: 'joined',
      networkName: 'Friends-WiFi',
      isHome: true,
    });
    expect(result.current.needsInvite).toBe(false);
    expect(result.current.deviceId).toBe('guest-1');
  });

  it('sends the push token as soon as it arrives after a guest join that had none', async () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.clear();
    // The real service stores the row it was given; the mock must too.
    deviceService.registerDevice.mockImplementation(async () => {
      await AsyncStorage.setItem(
        STORAGE_KEYS.DEVICE_ID,
        JSON.stringify('guest-1'),
      );
      return {
        device_id: 'guest-1',
        is_guest: true,
        device_token: 'device-token',
        network_name: 'Friends-WiFi',
        status: 'ONLINE',
      };
    });
    const {result, rerender} = renderHook(
      ({token, ready}: {token: string | null; ready: boolean}) =>
        useDeviceRegistration(token, ready, null, true, true),
      {initialProps: {token: null as string | null, ready: false}},
    );

    // Consent was given a moment ago: no token yet, and the join goes anyway.
    await act(async () => {
      await result.current.joinWithCode('ABCDE-FGHJK');
    });
    expect(deviceService.registerDevice).toHaveBeenCalledTimes(1);
    expect(deviceService.registerDevice).toHaveBeenLastCalledWith(
      expect.objectContaining({invite_code: 'ABCDE-FGHJK', push_token: ''}),
    );

    rerender({token: 'push-token', ready: true});
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(2),
    );
    const [resent] = deviceService.registerDevice.mock.calls[1];
    expect(resent.push_token).toBe('push-token');
    expect(resent.invite_code).toBeUndefined();
    await AsyncStorage.clear();
  });

  it('claims this WiFi as a network of its own on request', async () => {
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );
    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));
    deviceService.registerDevice.mockResolvedValueOnce({
      device_id: 'device-1',
      is_guest: false,
      device_token: null,
      network_name: 'Cabin',
      status: 'ONLINE',
    });

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.claimThisWifi();
    });

    expect(deviceService.registerDevice).toHaveBeenLastCalledWith(
      expect.objectContaining({new_network: true}),
    );
    expect(deviceService.registerDevice).not.toHaveBeenLastCalledWith(
      expect.objectContaining({invite_code: expect.anything()}),
    );
    expect(outcome).toEqual({
      kind: 'joined',
      networkName: 'Cabin',
      isHome: true,
    });
  });

  it('forgets its row and registers afresh after leaving a network', async () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );
    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('device-1'),
    );
    deviceService.registerDevice.mockResolvedValueOnce({
      device_id: 'device-2',
      is_guest: false,
      device_token: null,
      network_name: 'Home-WiFi',
      status: 'ONLINE',
    });

    await act(async () => {
      await result.current.reregister();
    });

    expect(deviceService.registerDevice).toHaveBeenCalledTimes(2);
    expect(deviceService.registerDevice).toHaveBeenLastCalledWith(
      expect.not.objectContaining({new_network: true}),
    );
    expect(result.current.deviceId).toBe('device-2');
    expect(await AsyncStorage.getItem(STORAGE_KEYS.DEVICE_ID)).toBeNull();
  });

  it('forgets the old admin flag when it registers afresh', async () => {
    deviceService.registerDevice.mockResolvedValueOnce({
      device_id: 'device-1',
      is_guest: false,
      device_token: null,
      network_name: 'Home-WiFi',
      status: 'ONLINE',
      is_network_admin: true,
    });
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );
    await waitFor(() => expect(result.current.isNetworkAdmin).toBe(true));
    deviceService.registerDevice.mockRejectedValueOnce([
      {code: 'SYS_001', message: 'offline'},
    ]);

    await act(async () => {
      await result.current.reregister();
    });

    // Not the left network's answer: unknown until a registration says.
    expect(result.current.isNetworkAdmin).toBeNull();
  });

  it('reports no WiFi instead of joining when the BSSID is unreadable', async () => {
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, null, true, true),
    );
    await act(async () => undefined);
    deviceService.getWifiMacAddress.mockResolvedValue(null);

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.joinWithCode('ABCDE-FGHJK');
    });

    expect(outcome).toEqual({kind: 'no-wifi'});
  });

  it('says why the BSSID cannot be read, and asks only when told to', async () => {
    deviceService.getWifiMacAddress.mockResolvedValue(null);
    deviceService.getLocationPermission.mockResolvedValue('approximate');
    deviceService.requestLocationPermission.mockResolvedValue('granted');

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );

    await waitFor(() =>
      expect(result.current.locationIssue).toBe('approximate'),
    );
    expect(deviceService.registerDevice).not.toHaveBeenCalled();
    expect(deviceService.requestLocationPermission).not.toHaveBeenCalled();

    deviceService.getWifiMacAddress.mockResolvedValue('00:1A:2B:3C:4D:5E');
    await act(async () => {
      await result.current.fixLocation();
    });

    expect(deviceService.requestLocationPermission).toHaveBeenCalled();
    await waitFor(() => expect(result.current.locationIssue).toBeNull());
    expect(deviceService.registerDevice).toHaveBeenCalled();
  });

  it('opens the settings for a permanently refused location', async () => {
    deviceService.getWifiMacAddress.mockResolvedValue(null);
    deviceService.getLocationPermission.mockResolvedValue('denied');
    deviceService.requestLocationPermission.mockResolvedValue('blocked');

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );
    await waitFor(() => expect(result.current.locationIssue).toBe('denied'));

    await act(async () => {
      await result.current.fixLocation();
    });
    await waitFor(() => expect(result.current.locationIssue).toBe('blocked'));

    await act(async () => {
      await result.current.fixLocation();
    });
    expect(deviceService.openAppSettings).toHaveBeenCalled();
  });

  it('sends nothing before consent', async () => {
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, false),
    );

    await act(async () => undefined);
    expect(deviceService.getWifiMacAddress).not.toHaveBeenCalled();
    expect(deviceService.registerDevice).not.toHaveBeenCalled();
    expect(result.current.deviceId).toBeNull();
  });

  it('never registers a signed-out phone as a bare guest', async () => {
    renderHook(() =>
      useDeviceRegistration('push-token', true, null, true, true),
    );

    await act(async () => undefined);
    expect(deviceService.registerDevice).not.toHaveBeenCalled();
  });

  it('sends the accepted terms version with a registration', async () => {
    renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );

    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledWith(
        expect.objectContaining({terms_version: TERMS_VERSION}),
      ),
    );
  });

  it('does not register until the push token has settled', async () => {
    const {rerender} = renderHook(
      ({ready}: {ready: boolean}) =>
        useDeviceRegistration('push-token', ready, 'user-1', true, true),
      {initialProps: {ready: false}},
    );

    await waitFor(() =>
      expect(deviceService.registerDevice).not.toHaveBeenCalled(),
    );

    rerender({ready: true});
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalled(),
    );
    expect(deviceService.registerDevice).toHaveBeenCalledTimes(1);
  });

  it('registers once an account signs in on a fresh install', async () => {
    const {rerender} = renderHook(
      ({uid}: {uid: string | null}) =>
        useDeviceRegistration('push-token', true, uid, true, true),
      {initialProps: {uid: null as string | null}},
    );

    await act(async () => undefined);
    expect(deviceService.registerDevice).not.toHaveBeenCalled();

    rerender({uid: 'user-1'});
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(1),
    );
  });

  it('lets the server turn the guest row into the account row on sign-in', async () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('guest-row'),
    );

    const {rerender} = renderHook(
      ({uid}: {uid: string | null}) =>
        useDeviceRegistration('push-token', true, uid, true, true),
      {initialProps: {uid: null as string | null}},
    );
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(1),
    );

    rerender({uid: 'user-1'});
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(2),
    );
    // Same install id both times; no client-side DELETE (FE-001).
    expect(
      deviceService.registerDevice.mock.calls.map(([body]) => body.install_id),
    ).toEqual(['test-install-id', 'test-install-id']);
    expect(deviceService.removeDevice).not.toHaveBeenCalled();
  });

  it('keeps one registration through sign-out, sign-in and relaunch (FE-001)', async () => {
    const {rerender, unmount} = renderHook(
      ({uid}: {uid: string | null}) =>
        useDeviceRegistration('push-token', true, uid, true, true),
      {initialProps: {uid: 'user-1' as string | null}},
    );
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(1),
    );

    rerender({uid: null});
    await act(async () => undefined);
    // Signed out: no guest registration, and nothing deleted.
    expect(deviceService.registerDevice).toHaveBeenCalledTimes(1);

    rerender({uid: 'user-1'});
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(2),
    );
    unmount();

    const relaunched = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true, true),
    );
    await waitFor(() =>
      expect(relaunched.result.current.deviceId).toBe('device-1'),
    );

    const installIds = deviceService.registerDevice.mock.calls.map(
      ([body]) => body.install_id,
    );
    expect(new Set(installIds)).toEqual(new Set(['test-install-id']));
    expect(deviceService.removeDevice).not.toHaveBeenCalled();
  });

  it('queues a registration asked for while one is out, never drops it (FE-002)', async () => {
    let finishFirst: () => void = () => undefined;
    deviceService.registerDevice.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishFirst = () =>
            resolve({
              device_id: 'guest-row',
              is_guest: true,
              device_token: 'device-jwt',
              network_name: 'Home-WiFi',
              status: 'ONLINE',
            });
        }),
    );
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('guest-row'),
    );

    const {result, rerender} = renderHook(
      ({uid, token}: {uid: string | null; token: string}) =>
        useDeviceRegistration(token, true, uid, true, true),
      {initialProps: {uid: null as string | null, token: 'push-token'}},
    );
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(1),
    );

    // A sign-in and a token rotation while the guest registration is out.
    rerender({uid: 'user-1', token: 'push-token'});
    rerender({uid: 'user-1', token: 'rotated-token'});
    await act(async () => undefined);
    expect(deviceService.registerDevice).toHaveBeenCalledTimes(1);

    await act(async () => finishFirst());

    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));
    const calls = deviceService.registerDevice.mock.calls;
    // Strictly one at a time, and the last one carries the latest token.
    expect(calls[calls.length - 1][0].push_token).toBe('rotated-token');
  });

  it('keeps the owned row when the user signs out', async () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('owned-row'),
    );

    const {rerender} = renderHook(
      ({uid}: {uid: string | null}) =>
        useDeviceRegistration('push-token', true, uid, true, true),
      {initialProps: {uid: 'user-1' as string | null}},
    );
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalled(),
    );

    rerender({uid: null});
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalled(),
    );
    expect(deviceService.removeDevice).not.toHaveBeenCalled();
  });

  it('does not retire the device while the session is still restoring', async () => {
    // userId is null during restore even for a signed-in user.
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('owned-row'),
    );

    const {rerender} = renderHook(
      ({uid, ready}: {uid: string | null; ready: boolean}) =>
        useDeviceRegistration('push-token', true, uid, ready, true),
      {initialProps: {uid: null as string | null, ready: false}},
    );

    // Session restores: auth becomes ready and the user appears together.
    rerender({uid: 'user-1', ready: true});
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalled(),
    );
    expect(deviceService.removeDevice).not.toHaveBeenCalled();
  });

  it('reuses the device ID a previous launch stored', async () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('old-id'),
    );

    const {result} = renderHook(() =>
      useDeviceRegistration(null, true, 'user-1', true, true),
    );

    await waitFor(() => expect(result.current.deviceId).toBeTruthy());
  });
});

describe('RootNavigator', () => {
  it('shows the splash while the session is being restored', () => {
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: false,
      isLoading: true,
    });

    render(<RootNavigator />);

    expect(screen.getByText(SPLASH_STRINGS.TITLE)).toBeTruthy();
  });

  it('shows the auth stack when signed out', () => {
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
      login: jest.fn(),
    });

    render(<RootNavigator />);

    expect(screen.getByText('AUTH STACK')).toBeTruthy();
  });

  it('shows the app stack when signed in', () => {
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: {
        user_id: 'u1',
        email: 'dev@example.com',
        created_at: '',
        terms_version: TERMS_VERSION,
      },
    });

    render(<RootNavigator />);

    expect(screen.getByText('APP STACK')).toBeTruthy();
    expect(screen.queryByText('AUTH STACK')).toBeNull();
  });

  it('takes a new install straight to sign-in: terms are accepted on Sign up, once', () => {
    useConsentMock.useConsent.mockReturnValue(
      consentState({
        hasAcceptedTerms: false,
        locationDisclosure: 'unanswered',
      }),
    );
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });

    render(<RootNavigator />);

    expect(screen.getByText('AUTH STACK')).toBeTruthy();
    expect(screen.queryByText('CONSENT TermsAccept')).toBeNull();
  });

  it('asks a signed-out guest that accepted an earlier version to accept again', () => {
    useConsentMock.useConsent.mockReturnValue(
      consentState({hasAcceptedTerms: false, hasStaleTerms: true}),
    );
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });

    render(<RootNavigator />);

    expect(screen.getByText('CONSENT TermsAccept')).toBeTruthy();
    expect(screen.queryByText('AUTH STACK')).toBeNull();
  });

  it('lets a stale guest sign in instead of accepting the update', () => {
    useConsentMock.useConsent.mockReturnValue(
      consentState({
        hasAcceptedTerms: false,
        hasStaleTerms: true,
        isTermsDeferred: true,
      }),
    );
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });

    render(<RootNavigator />);

    expect(screen.getByText('AUTH STACK')).toBeTruthy();
    expect(screen.queryByText('CONSENT TermsAccept')).toBeNull();
  });

  it('asks an account to accept again when neither it nor this install holds the new version', () => {
    useConsentMock.useConsent.mockReturnValue(
      consentState({hasAcceptedTerms: false, hasStaleTerms: true}),
    );
    const acceptTerms = jest.fn(async () => undefined);
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: STALE_ACCOUNT,
      acceptTerms,
    });

    render(<RootNavigator />);

    expect(screen.getByText('CONSENT TermsAccept')).toBeTruthy();
    expect(screen.queryByText('APP STACK')).toBeNull();
    expect(acceptTerms).not.toHaveBeenCalled();
  });

  it('records the install acceptance on a stale account without showing the terms again', async () => {
    const acceptTerms = jest.fn(async () => undefined);
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: STALE_ACCOUNT,
      acceptTerms,
    });

    render(<RootNavigator />);

    // The splash, not the terms, while the server is told.
    expect(screen.getByText(SPLASH_STRINGS.TITLE)).toBeTruthy();
    expect(screen.queryByText('CONSENT TermsAccept')).toBeNull();
    await waitFor(() => expect(acceptTerms).toHaveBeenCalledTimes(1));
  });

  it('falls back to the terms screen, once, when the silent acceptance fails', async () => {
    const acceptTerms = jest.fn(async () => {
      throw new Error('offline');
    });
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: STALE_ACCOUNT,
      acceptTerms,
    });

    render(<RootNavigator />);

    expect(await screen.findByText('CONSENT TermsAccept')).toBeTruthy();
    expect(acceptTerms).toHaveBeenCalledTimes(1);
  });

  it('tells the server for the new account when the account changes mid-request', async () => {
    let settle: () => void = () => undefined;
    const acceptTerms = jest.fn(
      () =>
        new Promise<void>(resolve => {
          settle = resolve;
        }),
    );
    const signedInAs = (userId: string): void => {
      useAuthMock.useAuth.mockReturnValue({
        isAuthenticated: true,
        isLoading: false,
        user: {...STALE_ACCOUNT, user_id: userId},
        acceptTerms,
      });
    };
    signedInAs('account-a');
    const view = render(<RootNavigator />);
    await waitFor(() => expect(acceptTerms).toHaveBeenCalledTimes(1));

    // Account B arrives while A's request is still out.
    signedInAs('account-b');
    view.rerender(<RootNavigator />);
    await act(async () => settle());

    // B gets its own request instead of a splash that never ends.
    await waitFor(() => expect(acceptTerms).toHaveBeenCalledTimes(2));
    await act(async () => settle());
  });

  it('tries the same account again after it signs out and back in', async () => {
    const acceptTerms = jest.fn(async () => {
      throw new Error('offline');
    });
    const signedIn = {
      isAuthenticated: true,
      isLoading: false,
      user: STALE_ACCOUNT,
      acceptTerms,
    };
    useAuthMock.useAuth.mockReturnValue(signedIn);
    const view = render(<RootNavigator />);
    expect(await screen.findByText('CONSENT TermsAccept')).toBeTruthy();

    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
      user: null,
      acceptTerms,
    });
    view.rerender(<RootNavigator />);
    await screen.findByText('AUTH STACK');

    useAuthMock.useAuth.mockReturnValue(signedIn);
    view.rerender(<RootNavigator />);
    await waitFor(() => expect(acceptTerms).toHaveBeenCalledTimes(2));
  });

  it('records an account acceptance on this install too', async () => {
    const consent = consentState({hasAcceptedTerms: false});
    useConsentMock.useConsent.mockReturnValue(consent);
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: {...STALE_ACCOUNT, terms_version: TERMS_VERSION},
    });

    render(<RootNavigator />);

    expect(screen.getByText('APP STACK')).toBeTruthy();
    await waitFor(() => expect(consent.acceptTerms).toHaveBeenCalledTimes(1));
  });

  it('shows the location disclosure to an account that has not answered it', () => {
    useConsentMock.useConsent.mockReturnValue(
      consentState({locationDisclosure: 'unanswered'}),
    );
    useAuthMock.useAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: {
        user_id: 'u1',
        email: 'dev@example.com',
        created_at: '',
        terms_version: TERMS_VERSION,
      },
    });

    render(<RootNavigator />);

    expect(screen.getByText('CONSENT LocationDisclosure')).toBeTruthy();
  });
});
