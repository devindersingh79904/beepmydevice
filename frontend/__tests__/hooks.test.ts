import React from 'react';
import {act, renderHook, waitFor} from '@testing-library/react-native';

import {AuthProvider} from '../src/context/AuthContext';
import {DeviceProvider} from '../src/context/DeviceContext';
import {ErrorProvider} from '../src/context/ErrorContext';
import {useAuth} from '../src/hooks/useAuth';
import {useDevices} from '../src/hooks/useDevices';
import {useErrors} from '../src/hooks/useErrors';
import type {Device, DeviceStatusUpdate} from '../src/types/device';
import {ERROR_AUTO_CLOSE_MS, WS_EVENTS} from '../src/utils/constants';
import {TERMS_VERSION} from '../src/constants/legal';

jest.mock('../src/services/auth');
jest.mock('../src/services/device');
jest.mock('../src/services/alert');
jest.mock('../src/services/websocket');
jest.mock('../src/services/notification');

const authService = require('../src/services/auth') as jest.Mocked<
  typeof import('../src/services/auth')
>;
const deviceService = require('../src/services/device') as jest.Mocked<
  typeof import('../src/services/device')
>;
const websocketService = require('../src/services/websocket') as jest.Mocked<
  typeof import('../src/services/websocket')
>;

function buildDevice(overrides: Partial<Device> = {}): Device {
  return {
    device_id: 'device-1',
    device_name: 'Pixel 8',
    device_type: 'android',
    device_os_version: '14',
    battery_level: 50,
    status: 'OFFLINE',
    last_heartbeat: null,
    created_at: new Date().toISOString(),
    is_guest: false,
    ...overrides,
  };
}

/** One page of a list response. */
function page(
  items: Device[],
  current: number,
  totalPages = 2,
): Awaited<ReturnType<typeof deviceService.listDevices>> {
  return {
    items,
    pagination: {
      current_page: current,
      total_pages: totalPages,
      total_count: items.length,
      page_size: items.length,
      has_next: current < totalPages,
      has_prev: current > 1,
    },
  };
}

/** Providers in the same order App.tsx mounts them. */
function wrapper({children}: {children: React.ReactNode}): React.JSX.Element {
  return React.createElement(
    ErrorProvider,
    null,
    React.createElement(
      AuthProvider,
      null,
      React.createElement(DeviceProvider, null, children),
    ),
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  authService.getStoredToken.mockResolvedValue(null);
  authService.getStoredUser.mockResolvedValue(null);
  deviceService.listDevices.mockResolvedValue({
    items: [],
    pagination: {
      current_page: 1,
      total_pages: 1,
      total_count: 0,
      page_size: 20,
      has_next: false,
      has_prev: false,
    },
  });
  deviceService.getWifiNetworkName.mockResolvedValue('Home-WiFi');
  websocketService.onStatusUpdate.mockReturnValue(jest.fn());
  websocketService.onConnectionChange.mockReturnValue(jest.fn());
});

describe('useAuth', () => {
  it('throws when used outside an AuthProvider', () => {
    // The error is thrown during render; silence React's own console noise.
    const consoleError = jest.spyOn(console, 'error').mockImplementation();

    expect(() => renderHook(() => useAuth())).toThrow(
      'useAuth must be used inside an AuthProvider',
    );

    consoleError.mockRestore();
  });

  it("does not mistake a guest's device token for a session", async () => {
    authService.getStoredToken.mockResolvedValue('guest-device-token');
    authService.getStoredUser.mockResolvedValue(null);

    const {result} = renderHook(() => useAuth(), {wrapper});

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('restores a persisted session on mount', async () => {
    authService.getStoredToken.mockResolvedValue('stored-jwt');
    authService.getStoredUser.mockResolvedValue({
      user_id: 'user-1',
      email: 'dev@example.com',
      created_at: new Date().toISOString(),
    });

    const {result} = renderHook(() => useAuth(), {wrapper});

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user?.email).toBe('dev@example.com');
  });

  it('clears local state on logout even if the network call fails', async () => {
    authService.getStoredToken.mockResolvedValue('stored-jwt');
    authService.getStoredUser.mockResolvedValue({
      user_id: 'user-1',
      email: 'dev@example.com',
      created_at: new Date().toISOString(),
    });
    authService.logout.mockResolvedValue(undefined);

    const {result} = renderHook(() => useAuth(), {wrapper});
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(async () => {
      await result.current.logout();
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
  });
  it('signs up straight into a session that knows its user (PLAY-047)', async () => {
    const newUser = {
      user_id: 'user-1',
      email: 'new@example.com',
      created_at: new Date().toISOString(),
      terms_version: TERMS_VERSION,
    };
    authService.register.mockResolvedValue({
      user_id: newUser.user_id,
      token: 'new-jwt',
      token_type: 'bearer',
      expires_at: '',
      terms_version: TERMS_VERSION,
    });
    // Read once while restoring (no session), then for the new account, held
    // open so the render between the two awaits can be seen.
    let releaseUser: (user: typeof newUser) => void = () => undefined;
    authService.getStoredUser.mockResolvedValueOnce(null).mockReturnValueOnce(
      new Promise(resolve => {
        releaseUser = resolve;
      }),
    );
    // Every render RootNavigator would see: one signed in with no user was
    // taken for unaccepted terms and asked a new account to accept again.
    const owesTerms: boolean[] = [];
    const {result} = renderHook(
      () => {
        const auth = useAuth();
        owesTerms.push(
          auth.isAuthenticated && auth.user?.terms_version !== TERMS_VERSION,
        );
        return auth;
      },
      {wrapper},
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let signingUp: Promise<void> = Promise.resolve();
    await act(async () => {
      signingUp = result.current.register({
        email: newUser.email,
        password: 'CorrectHorse9',
        terms_version: TERMS_VERSION,
      });
    });
    await act(async () => {
      releaseUser(newUser);
      await signingUp;
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(owesTerms).not.toContain(true);
  });
});

describe('useDevices', () => {
  beforeEach(() => {
    authService.getStoredToken.mockResolvedValue('stored-jwt');
    authService.getStoredUser.mockResolvedValue({
      user_id: 'user-1',
      email: 'dev@example.com',
      created_at: new Date().toISOString(),
    });
  });

  it('applies WebSocket status updates without refetching', async () => {
    deviceService.listDevices.mockResolvedValue({
      items: [buildDevice({status: 'OFFLINE'})],
      pagination: {
        current_page: 1,
        total_pages: 1,
        total_count: 1,
        page_size: 20,
        has_next: false,
        has_prev: false,
      },
    });
    let emit: ((update: DeviceStatusUpdate) => void) | null = null;
    websocketService.onStatusUpdate.mockImplementation(callback => {
      emit = callback;
      return jest.fn();
    });

    const {result} = renderHook(() => useDevices(), {wrapper});
    await waitFor(() => expect(result.current.devices).toHaveLength(1));
    const callsAfterLoad = deviceService.listDevices.mock.calls.length;

    act(() => {
      emit?.({
        type: WS_EVENTS.DEVICE_STATUS,
        device_id: 'device-1',
        status: 'ONLINE',
        battery: null,
        timestamp: new Date().toISOString(),
      });
    });

    expect(result.current.devices[0].status).toBe('ONLINE');
    expect(deviceService.listDevices).toHaveBeenCalledTimes(callsAfterLoad);
  });

  it('applies battery updates in place', async () => {
    deviceService.listDevices.mockResolvedValue({
      items: [buildDevice({battery_level: 50})],
      pagination: {
        current_page: 1,
        total_pages: 1,
        total_count: 1,
        page_size: 20,
        has_next: false,
        has_prev: false,
      },
    });
    let emit: ((update: DeviceStatusUpdate) => void) | null = null;
    websocketService.onStatusUpdate.mockImplementation(callback => {
      emit = callback;
      return jest.fn();
    });

    const {result} = renderHook(() => useDevices(), {wrapper});
    await waitFor(() => expect(result.current.devices).toHaveLength(1));

    act(() => {
      emit?.({
        type: WS_EVENTS.DEVICE_STATUS,
        device_id: 'device-1',
        status: null,
        battery: 12,
        timestamp: new Date().toISOString(),
      });
    });

    expect(result.current.devices[0].battery_level).toBe(12);
    expect(result.current.devices[0].status).toBe('OFFLINE');
  });

  it('loads every page and lists each device once (FE-003, FE-004)', async () => {
    // Page 2 repeats a device that moved across the page boundary.
    deviceService.listDevices
      .mockResolvedValueOnce(
        page([buildDevice({device_id: 'a'}), buildDevice({device_id: 'b'})], 1),
      )
      .mockResolvedValueOnce(
        page([buildDevice({device_id: 'b'}), buildDevice({device_id: 'c'})], 2),
      );

    const {result} = renderHook(() => useDevices(), {wrapper});

    await waitFor(() => expect(result.current.devices).toHaveLength(3));
    expect(result.current.devices.map(device => device.device_id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('refetches on a frame it cannot apply in place, without duplicating (FE-005)', async () => {
    deviceService.listDevices.mockResolvedValue(page([buildDevice()], 1, 1));
    let emit: ((update: DeviceStatusUpdate) => void) | null = null;
    websocketService.onStatusUpdate.mockImplementation(callback => {
      emit = callback;
      return jest.fn();
    });
    const {result} = renderHook(() => useDevices(), {wrapper});
    await waitFor(() => expect(result.current.devices).toHaveLength(1));

    // Another phone registered: the server says so, the list is refetched.
    deviceService.listDevices.mockResolvedValue(
      page([buildDevice(), buildDevice({device_id: 'device-2'})], 1, 1),
    );
    act(() => {
      emit?.({
        type: WS_EVENTS.DEVICE_ADDED,
        device_id: 'device-2',
        status: null,
        battery: null,
        timestamp: new Date().toISOString(),
      });
      // A heartbeat of the newcomer before the refetch lands.
      emit?.({
        type: WS_EVENTS.DEVICE_STATUS,
        device_id: 'device-2',
        status: 'ONLINE',
        battery: 90,
        timestamp: new Date().toISOString(),
      });
    });

    await waitFor(() => expect(result.current.devices).toHaveLength(2));
    expect(result.current.devices.map(device => device.device_id)).toEqual([
      'device-1',
      'device-2',
    ]);
  });

  it('drops a device the server says has left the network', async () => {
    deviceService.listDevices.mockResolvedValue(page([buildDevice()], 1, 1));
    let emit: ((update: DeviceStatusUpdate) => void) | null = null;
    websocketService.onStatusUpdate.mockImplementation(callback => {
      emit = callback;
      return jest.fn();
    });
    const {result} = renderHook(() => useDevices(), {wrapper});
    await waitFor(() => expect(result.current.devices).toHaveLength(1));

    deviceService.listDevices.mockResolvedValue(page([], 1, 1));
    act(() => {
      emit?.({
        type: WS_EVENTS.DEVICE_REMOVED,
        device_id: 'device-1',
        status: null,
        battery: null,
        timestamp: new Date().toISOString(),
      });
    });

    await waitFor(() => expect(result.current.devices).toHaveLength(0));
  });

  it('refetches when the app returns to the foreground (FE-005)', async () => {
    const {AppState} = require('react-native');
    const listeners: ((state: string) => void)[] = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type: unknown, listener: unknown) => {
        listeners.push(listener as (state: string) => void);
        return {remove: jest.fn()};
      });
    deviceService.listDevices.mockResolvedValue(page([buildDevice()], 1, 1));
    const {result} = renderHook(() => useDevices(), {wrapper});
    await waitFor(() => expect(result.current.devices).toHaveLength(1));

    deviceService.listDevices.mockResolvedValue(
      page([buildDevice(), buildDevice({device_id: 'device-2'})], 1, 1),
    );
    await act(async () => listeners.forEach(listener => listener('active')));

    await waitFor(() => expect(result.current.devices).toHaveLength(2));
  });
});

describe('useErrors', () => {
  it('auto-clears errors after ERROR_AUTO_CLOSE_MS', async () => {
    jest.useFakeTimers();
    const {result} = renderHook(() => useErrors(), {wrapper});

    act(() => {
      result.current.showErrors([
        {code: 'SYS_001', message: 'Something broke'},
      ]);
    });
    expect(result.current.errors).toHaveLength(1);

    act(() => {
      jest.advanceTimersByTime(ERROR_AUTO_CLOSE_MS);
    });

    expect(result.current.errors).toHaveLength(0);
    jest.useRealTimers();
  });

  it('maps VAL_ errors onto fieldErrors by field name', () => {
    const {result} = renderHook(() => useErrors(), {wrapper});

    act(() => {
      result.current.showErrors([
        {
          code: 'VAL_003',
          message: 'Enter a valid email address',
          field: 'email',
        },
        {code: 'SYS_001', message: 'Unrelated banner error'},
      ]);
    });

    expect(result.current.fieldErrors).toEqual({
      email: 'Enter a valid email address',
    });
  });
});
