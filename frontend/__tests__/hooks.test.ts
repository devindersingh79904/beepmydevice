import React from 'react';
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';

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
    const {result} = renderHook(() => useErrors(), {wrapper: ErrorProvider});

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
    // ErrorProvider alone: the full tree would restore a session after the
    // test's last act and warn about it (nothing here reads the session).
    const {result} = renderHook(() => useErrors(), {wrapper: ErrorProvider});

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

  it('drops session-ending errors and keeps the ones about the request', () => {
    const {result} = renderHook(() => useErrors(), {wrapper: ErrorProvider});

    act(() => {
      result.current.showErrors([
        {code: 'AUTH_002', message: 'Your session has expired'},
        {code: 'AUTH_003', message: 'Session changed'},
        {code: 'AUTH_003', message: 'Bad link', field: 'token'},
        {code: 'AUTH_004', message: 'Not allowed'},
      ]);
    });

    expect(result.current.errors.map(error => error.message)).toEqual([
      'Bad link',
      'Not allowed',
    ]);
  });

  it('leaves the current banner when only session-ending errors arrive', () => {
    const {result} = renderHook(() => useErrors(), {wrapper: ErrorProvider});
    const shown = {code: 'SYS_001', message: 'Something broke'};

    act(() => result.current.showErrors([shown]));
    act(() =>
      result.current.showErrors([{code: 'AUTH_003', message: 'Session changed'}]),
    );

    expect(result.current.errors).toEqual([shown]);
  });
});

describe('pull-to-refresh (PLAY-023, PLAY-038)', () => {
  async function signedIn(): Promise<{
    current: ReturnType<typeof useDevices>;
  }> {
    authService.getStoredToken.mockResolvedValue('jwt');
    authService.getStoredUser.mockResolvedValue({
      user_id: 'u1',
      email: 'dev@example.com',
      created_at: '',
      terms_version: TERMS_VERSION,
    });
    const {result} = renderHook(() => useDevices(), {wrapper});
    await waitFor(() => expect(deviceService.listDevices).toHaveBeenCalled());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    return result;
  }

  it('stops the spinner even when the reload throws', async () => {
    const result = await signedIn();
    deviceService.listDevices.mockRejectedValueOnce(new Error('boom'));

    await act(async () => {
      await result.current.refresh().catch(() => undefined);
    });

    expect(result.current.isRefreshing).toBe(false);
  });

  it('reopens a status socket that gave up', async () => {
    const result = await signedIn();
    websocketService.reconnectNow.mockClear();

    await act(async () => {
      await result.current.refresh();
    });

    expect(websocketService.reconnectNow).toHaveBeenCalledTimes(1);
  });

  it('reopens the socket when the app returns to the foreground', async () => {
    const {AppState} = require('react-native');
    const listeners: ((state: string) => void)[] = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type: unknown, listener: unknown) => {
        listeners.push(listener as (state: string) => void);
        return {remove: jest.fn()};
      });
    await signedIn();
    websocketService.reconnectNow.mockClear();

    await act(async () => {
      listeners.forEach(listener => listener('active'));
    });

    expect(websocketService.reconnectNow).toHaveBeenCalled();
  });
});

describe('useRunSafely (PLAY-022)', () => {
  const {useRunSafely} =
    require('../src/hooks/useRunSafely') as typeof import('../src/hooks/useRunSafely');

  function renderRunner(): {
    current: {run: ReturnType<typeof useRunSafely>; errors: unknown[]};
  } {
    const {result} = renderHook(
      () => ({run: useRunSafely(), errors: useErrors().errors}),
      {wrapper},
    );
    return result;
  }

  it('shows an API failure in the banner as it came', async () => {
    const result = renderRunner();
    const apiErrors = [{code: 'ALERT_001', message: 'Not on your network'}];

    await act(async () => {
      result.current.run(async () => {
        throw apiErrors;
      });
    });

    await waitFor(() => expect(result.current.errors).toEqual(apiErrors));
  });

  it('shows the generic banner for anything else, sync or async', async () => {
    const result = renderRunner();

    await act(async () => {
      result.current.run(() => {
        throw new TypeError('undefined is not a function');
      });
    });

    await waitFor(() =>
      expect(result.current.errors).toEqual([
        {code: 'SYS_001', message: 'Something went wrong. Please try again.'},
      ]),
    );
  });
});

describe('global error handler (PLAY-022)', () => {
  type Handler = (error: unknown, isFatal?: boolean) => void;
  const globals = globalThis as unknown as {
    ErrorUtils?: {
      getGlobalHandler: () => Handler;
      setGlobalHandler: (handler: Handler) => void;
    };
  };
  let installed: Handler = () => undefined;
  const previous = jest.fn();
  let original: typeof globals.ErrorUtils;

  beforeEach(() => {
    original = globals.ErrorUtils;
    globals.ErrorUtils = {
      getGlobalHandler: () => previous,
      setGlobalHandler: handler => {
        installed = handler;
      },
    };
    const {installGlobalErrorHandler} =
      require('../src/utils/globalErrors') as typeof import('../src/utils/globalErrors');
    installGlobalErrorHandler();
  });

  afterEach(() => {
    globals.ErrorUtils = original;
  });

  it('turns a non-fatal error into the generic banner', async () => {
    const {result} = renderHook(() => useErrors(), {wrapper});

    await act(async () => {
      installed(new Error('stray'), false);
    });

    expect(result.current.errors.map(error => error.code)).toEqual([
      'SYS_001',
    ]);
  });

  it('shows the ErrorBoundary fallback for a fatal error', async () => {
    const {ErrorBoundary} =
      require('../src/components/ErrorBoundary') as typeof import('../src/components/ErrorBoundary');
    const {Text} = require('react-native') as typeof import('react-native');
    render(
      React.createElement(
        ErrorBoundary,
        null,
        React.createElement(Text, null, 'APP'),
      ),
    );

    await act(async () => {
      installed(new Error('fatal'), true);
    });

    expect(screen.getByText('Something went wrong')).toBeTruthy();
    expect(screen.queryByText('APP')).toBeNull();
  });

  it('falls through to the previous handler when nothing can show a fatal error', () => {
    installed(new Error('headless'), true);

    expect(previous).toHaveBeenCalled();
  });

  describe('unhandled promise rejections', () => {
    type Tracker = {
      onUnhandled: (id: number, error: unknown) => void;
    };
    const hermesGlobal = globalThis as unknown as {
      HermesInternal?: {enablePromiseRejectionTracker: jest.Mock};
      __DEV__: boolean;
    };
    const enable = jest.fn();

    /** Installs with a fake Hermes and returns the tracker it registered. */
    function installTracker(): Tracker {
      hermesGlobal.HermesInternal = {enablePromiseRejectionTracker: enable};
      const {installGlobalErrorHandler} =
        require('../src/utils/globalErrors') as typeof import('../src/utils/globalErrors');
      installGlobalErrorHandler();
      const calls = enable.mock.calls;
      return calls[calls.length - 1][0] as Tracker;
    }

    afterEach(() => {
      delete hermesGlobal.HermesInternal;
      hermesGlobal.__DEV__ = true;
      enable.mockClear();
      previous.mockClear();
    });

    it('shows the banner and still reaches LogBox in development', async () => {
      const tracker = installTracker();
      const {result} = renderHook(() => useErrors(), {wrapper});
      const rejection = new Error('stray rejection');

      await act(async () => tracker.onUnhandled(7, rejection));

      expect(result.current.errors.map(error => error.code)).toEqual([
        'SYS_001',
      ]);
      expect(previous).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Uncaught (in promise, id: 7): "Error: stray rejection"',
          cause: rejection,
        }),
        false,
      );
    });

    it.each([
      ['a string', 'plain reason', ': "plain reason"'],
      ['an empty string', '', ''],
      ['undefined', undefined, ': "undefined"'],
    ])('words a rejection with %s as React Native does', (_, reason, tail) => {
      const {unhandledRejectionMessage} =
        require('../src/utils/globalErrors') as typeof import('../src/utils/globalErrors');

      expect(unhandledRejectionMessage(3, reason)).toBe(
        `Uncaught (in promise, id: 3)${tail}`,
      );
    });

    it('warns in development when a reported rejection is handled later', () => {
      const tracker = installTracker() as Tracker & {
        onHandled: (id: number) => void;
      };
      // Already spied (and quietened) by jest.after-env.js; this reads it.
      const warn = jest.spyOn(console, 'warn');
      const handled = (): string[] =>
        warn.mock.calls
          .map(call => String(call[0]))
          .filter(line => line.includes('Promise rejection handled'));

      tracker.onHandled(9);
      hermesGlobal.__DEV__ = false;
      tracker.onHandled(10);

      expect(handled()).toHaveLength(1);
      expect(handled()[0]).toContain('Promise rejection handled (id: 9)');
    });

    it('shows the banner without LogBox in release', async () => {
      hermesGlobal.__DEV__ = false;
      const tracker = installTracker();
      const {result} = renderHook(() => useErrors(), {wrapper});

      await act(async () => tracker.onUnhandled(8, new Error('release')));

      expect(result.current.errors.map(error => error.code)).toEqual([
        'SYS_001',
      ]);
      expect(previous).not.toHaveBeenCalled();
    });
  });
});

describe('useUpdatePrompt (PLAY-045)', () => {
  it('appears when the server needs a newer app, and Later hides it', async () => {
    const appVersion =
      require('../src/services/appVersion') as typeof import('../src/services/appVersion');
    const {useUpdatePrompt} =
      require('../src/hooks/useUpdatePrompt') as typeof import('../src/hooks/useUpdatePrompt');
    const {result} = renderHook(() => useUpdatePrompt());
    expect(result.current.isVisible).toBe(false);

    act(() => appVersion.recordMinimumVersion('99.0.0'));
    expect(result.current.isVisible).toBe(true);

    act(() => result.current.dismiss());
    expect(result.current.isVisible).toBe(false);
    act(() => appVersion.recordMinimumVersion('0.0.1'));
  });
});

describe('offline handling (FEAT-016)', () => {
  const NetInfo = jest.requireMock('@react-native-community/netinfo') as {
    addEventListener: jest.Mock;
  };
  const {ConnectivityProvider} =
    require('../src/context/ConnectivityContext') as typeof import('../src/context/ConnectivityContext');
  const {isConnected, isOnline, reachabilityConfiguration} =
    require('../src/services/connectivity') as typeof import('../src/services/connectivity');
  const {Screen} =
    require('../src/components/Screen') as typeof import('../src/components/Screen');
  const {Text} = require('react-native') as typeof import('react-native');

  /** The listener the provider registered; call it to change the network. */
  function network(): (state: object) => void {
    const calls = NetInfo.addEventListener.mock.calls;
    return calls[calls.length - 1][0] as (state: object) => void;
  }

  function connectedWrapper({
    children,
  }: {
    children: React.ReactNode;
  }): React.JSX.Element {
    return React.createElement(ConnectivityProvider, null, wrapper({children}));
  }

  it.each([
    [{isConnected: true, isInternetReachable: true}, true],
    [{isConnected: true, isInternetReachable: null}, true],
    [{isConnected: false, isInternetReachable: null}, false],
    [{isConnected: true, isInternetReachable: false}, false],
  ])('reads %p as online: %p', (state, expected) => {
    expect(isOnline(state as never)).toBe(expected);
  });

  it.each([
    [{isConnected: true, isInternetReachable: false}, true],
    [{isConnected: null, isInternetReachable: null}, true],
    [{isConnected: false, isInternetReachable: null}, false],
  ])('reads %p as connected: %p', (state, expected) => {
    expect(isConnected(state as never)).toBe(expected);
  });

  it('checks reachability against the API, never a third party', async () => {
    const config = reachabilityConfiguration('https://api.example.com');

    expect(config.reachabilityUrl).toBe('https://api.example.com/health');
    expect(config.reachabilityMethod).toBe('HEAD');
    expect(
      await config.reachabilityTest?.({ok: true} as Response),
    ).toBe(true);
    expect(
      await config.reachabilityTest?.({ok: false} as Response),
    ).toBe(false);
  });

  it('probes /health on Android too, at an interval that is not chatty', () => {
    const constants =
      require('../src/utils/constants') as typeof import('../src/utils/constants');
    const config = reachabilityConfiguration('https://api.example.com');

    // Android's VALIDATED check would otherwise decide the banner alone.
    expect(config.useNativeReachability).toBe(false);
    expect(config.reachabilityLongTimeout).toBe(
      constants.REACHABILITY_CHECK_INTERVAL_MS,
    );
    expect(config.reachabilityShortTimeout).toBe(
      constants.REACHABILITY_RETRY_INTERVAL_MS,
    );
    expect(config.reachabilityRequestTimeout).toBe(constants.API_TIMEOUT_MS);
    // No more often than the heartbeat while up; a retry within a minute.
    expect(constants.REACHABILITY_CHECK_INTERVAL_MS).toBeGreaterThanOrEqual(
      constants.HEARTBEAT_INTERVAL_MS,
    );
    expect(constants.REACHABILITY_RETRY_INTERVAL_MS).toBeGreaterThan(
      constants.REACHABILITY_TIMEOUT_MS,
    );
  });

  it('configures NetInfo before its first listener, and only once', () => {
    const NetInfoMock = jest.requireMock(
      '@react-native-community/netinfo',
    ) as {configure: jest.Mock; addEventListener: jest.Mock};
    jest.isolateModules(() => {
      const connectivity =
        require('../src/services/connectivity') as typeof import('../src/services/connectivity');
      NetInfoMock.configure.mockClear();
      NetInfoMock.addEventListener.mockClear();

      connectivity.onConnectivityChange(jest.fn());
      connectivity.onConnectivityChange(jest.fn());

      expect(NetInfoMock.configure).toHaveBeenCalledTimes(1);
      expect(NetInfoMock.configure).toHaveBeenCalledWith(
        expect.objectContaining({
          reachabilityUrl: 'http://localhost:8000/health',
        }),
      );
      expect(
        NetInfoMock.configure.mock.invocationCallOrder[0],
      ).toBeLessThan(NetInfoMock.addEventListener.mock.invocationCallOrder[0]);
    });
  });

  it('shows a calm banner on every screen while offline, and drops it after', async () => {
    render(
      React.createElement(
        ConnectivityProvider,
        null,
        React.createElement(Screen, null, React.createElement(Text, null, 'X')),
      ),
    );
    expect(screen.queryByTestId('offline-banner')).toBeNull();

    await act(async () => network()({isConnected: false}));
    expect(screen.getByText('No connection')).toBeTruthy();

    await act(async () => network()({isConnected: true}));
    expect(screen.queryByTestId('offline-banner')).toBeNull();
  });

  it('reloads the list and reopens the socket on reconnecting', async () => {
    authService.getStoredToken.mockResolvedValue('jwt');
    authService.getStoredUser.mockResolvedValue({
      user_id: 'u1',
      email: 'dev@example.com',
      created_at: '',
      terms_version: TERMS_VERSION,
    });
    renderHook(() => useDevices(), {wrapper: connectedWrapper});
    await waitFor(() => expect(deviceService.listDevices).toHaveBeenCalled());
    await act(async () => network()({isConnected: false}));
    deviceService.listDevices.mockClear();
    websocketService.reconnectNow.mockClear();

    await act(async () => network()({isConnected: true}));

    await waitFor(() => expect(deviceService.listDevices).toHaveBeenCalled());
    expect(websocketService.reconnectNow).toHaveBeenCalled();
  });
});
