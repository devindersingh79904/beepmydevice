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

beforeEach(() => {
  jest.clearAllMocks();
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
  notificationService.requestPermissionAndGetToken.mockResolvedValue(
    'push-token',
  );
  notificationService.onTokenRefresh.mockReturnValue(jest.fn());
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
  it('requests permission on mount and reports the token', async () => {
    const {result} = renderHook(() => usePushNotifications());

    await waitFor(() => expect(result.current.pushToken).toBe('push-token'));
    expect(result.current.hasPermission).toBe(true);
    expect(notificationService.startListening).toHaveBeenCalled();
  });

  it('reports no permission when the user declines', async () => {
    notificationService.requestPermissionAndGetToken.mockResolvedValue(null);

    const {result} = renderHook(() => usePushNotifications());

    await waitFor(() => expect(result.current.isRequesting).toBe(false));
    expect(result.current.hasPermission).toBe(false);
    expect(notificationService.startListening).not.toHaveBeenCalled();
  });
});

describe('useDeviceRegistration', () => {
  it('registers this device and starts heartbeating', async () => {
    jest.useFakeTimers();

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true),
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
      useDeviceRegistration('push-token', true, 'user-1', true),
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
      useDeviceRegistration('push-token', true, 'user-1', true),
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
      useDeviceRegistration('push-token', true, 'user-1', true),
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

  it('asks a new guest for an invite when the server requires one', async () => {
    deviceService.registerDevice.mockRejectedValueOnce([
      {code: 'INVITE_002', message: 'needs an invite', field: 'invite_code'},
    ]);

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, null, true),
    );

    await waitFor(() => expect(result.current.needsInvite).toBe(true));
    expect(result.current.deviceId).toBeNull();
  });

  it('joins with an invite code and clears the invite prompt', async () => {
    deviceService.registerDevice.mockRejectedValueOnce([
      {code: 'INVITE_002', message: 'needs an invite'},
    ]);
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, null, true),
    );
    await waitFor(() => expect(result.current.needsInvite).toBe(true));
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

  it('claims this WiFi as a network of its own on request', async () => {
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true),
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
      useDeviceRegistration('push-token', true, 'user-1', true),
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

  it('reports no WiFi instead of joining when the BSSID is unreadable', async () => {
    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, null, true),
    );
    await waitFor(() => expect(result.current.deviceId).toBe('device-1'));
    deviceService.getWifiMacAddress.mockResolvedValue(null);

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.joinWithCode('ABCDE-FGHJK');
    });

    expect(outcome).toEqual({kind: 'no-wifi'});
  });

  it('asks for location permission when the BSSID cannot be read', async () => {
    deviceService.getWifiMacAddress.mockResolvedValue(null);

    const {result} = renderHook(() =>
      useDeviceRegistration('push-token', true, 'user-1', true),
    );

    await waitFor(() =>
      expect(result.current.needsLocationPermission).toBe(true),
    );
    expect(deviceService.registerDevice).not.toHaveBeenCalled();
  });

  it('does not register until the push token has settled', async () => {
    const {rerender} = renderHook(
      ({ready}: {ready: boolean}) =>
        useDeviceRegistration('push-token', ready, 'user-1', true),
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

  it('registers again when a different account signs in', async () => {
    const {rerender} = renderHook(
      ({uid}: {uid: string | null}) =>
        useDeviceRegistration('push-token', true, uid, true),
      {initialProps: {uid: null as string | null}},
    );

    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalled(),
    );
    expect(deviceService.registerDevice).toHaveBeenCalledTimes(1);

    rerender({uid: 'user-1'});
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalledTimes(2),
    );
  });

  it('retires the guest row when the user signs in', async () => {
    const AsyncStorage =
      require('@react-native-async-storage/async-storage').default;
    await AsyncStorage.setItem(
      STORAGE_KEYS.DEVICE_ID,
      JSON.stringify('guest-row'),
    );

    const {rerender} = renderHook(
      ({uid}: {uid: string | null}) =>
        useDeviceRegistration('push-token', true, uid, true),
      {initialProps: {uid: null as string | null}},
    );
    await waitFor(() =>
      expect(deviceService.registerDevice).toHaveBeenCalled(),
    );

    rerender({uid: 'user-1'});
    await waitFor(() =>
      expect(deviceService.removeDevice).toHaveBeenCalledWith('guest-row'),
    );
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
        useDeviceRegistration('push-token', true, uid, true),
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
        useDeviceRegistration('push-token', true, uid, ready),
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
      useDeviceRegistration(null, true, 'user-1', true),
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

    expect(screen.getByText('BeepMyDevice')).toBeTruthy();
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
      user: {user_id: 'u1', email: 'dev@example.com', created_at: ''},
    });

    render(<RootNavigator />);

    expect(screen.getByText('APP STACK')).toBeTruthy();
    expect(screen.queryByText('AUTH STACK')).toBeNull();
  });
});
