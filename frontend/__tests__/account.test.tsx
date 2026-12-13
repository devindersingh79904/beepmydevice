import {TERMS_VERSION} from '../src/constants/legal';
import React from 'react';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';

import {AuthProvider} from '../src/context/AuthContext';
import {ConnectivityContext} from '../src/context/ConnectivityContext';
import {DeviceProvider} from '../src/context/DeviceContext';
import {ErrorProvider} from '../src/context/ErrorContext';
import {
  RegistrationContext,
  type RegistrationContextValue,
} from '../src/context/RegistrationContext';
import {
  BATTERY_HELP,
  HELP_STRINGS,
  LOGOUT_STRINGS,
  NOTIFICATION_SETTINGS_STRINGS,
  REGISTER_HELP,
  SETUP_STRINGS,
} from '../src/constants/strings';
import {HelpScreen} from '../src/screens/AppStack/HelpScreen';
import {useAlerts} from '../src/hooks/useAlerts';
import {useDeviceAlertHistory} from '../src/hooks/useDeviceAlertHistory';
import {useDevices} from '../src/hooks/useDevices';
import {usePreferences} from '../src/hooks/usePreferences';
import {
  ERROR_BOUNDARY_STRINGS,
  FORGOT_PASSWORD_STRINGS,
  PROFILE_STRINGS,
} from '../src/constants/strings';
import {ForgotPasswordScreen} from '../src/screens/AuthStack/ForgotPasswordScreen';
import {NotificationSettingsScreen} from '../src/screens/AppStack/NotificationSettingsScreen';
import {ProfileScreen} from '../src/screens/AppStack/ProfileScreen';
import {SettingsScreen} from '../src/screens/AppStack/SettingsScreen';

jest.mock('../src/services/auth');
jest.mock('../src/services/device');
jest.mock('../src/services/alert');
jest.mock('../src/services/websocket');
jest.mock('../src/services/notification');
jest.mock('../src/services/network', () => ({
  ...jest.requireActual('../src/services/network'),
  // Settings loads the network record (FEAT-009) on mount.
  getCurrentNetwork: jest.fn(async () => ({
    wifi_id: 'wifi-1',
    name: 'Home',
    ssid: 'HomeWiFi',
    bssids: ['AA:BB:CC:DD:EE:FF'],
    is_admin: true,
    member_count: 2,
    created_at: '2026-01-01T00:00:00Z',
  })),
  renameNetwork: jest.fn(),
}));

const mockNavigate = jest.fn();
let mockRouteParams: Record<string, string> = {deviceId: 'device-1'};
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    popTo: jest.fn(),
    goBack: jest.fn(),
  }),
  useRoute: () => ({params: mockRouteParams}),
}));

const authService = require('../src/services/auth') as jest.Mocked<
  typeof import('../src/services/auth')
>;
const alertService = require('../src/services/alert') as jest.Mocked<
  typeof import('../src/services/alert')
>;
const deviceService = require('../src/services/device') as jest.Mocked<
  typeof import('../src/services/device')
>;
const websocketService = require('../src/services/websocket') as jest.Mocked<
  typeof import('../src/services/websocket')
>;

const ALL_ON = {
  notifications_enabled: true,
  sound_enabled: true,
  vibration_enabled: true,
  alert_on_silent: false,
};

const registration: RegistrationContextValue = {
  needsInvite: false,
  locationIssue: null,
  fixLocation: jest.fn(),
  deviceId: null,
  notificationStatus: 'granted',
  fixNotifications: jest.fn(async () => undefined),
  deliveryChecks: null,
  fixPausing: jest.fn(async () => undefined),
  allowDnd: jest.fn(async () => undefined),
  joinWithCode: jest.fn(),
  claimThisWifi: jest.fn(),
  reregister: jest.fn(),
  isNetworkAdmin: null,
};

function Providers({children}: {children: React.ReactNode}): React.JSX.Element {
  return (
    <ErrorProvider>
      <AuthProvider>
        <DeviceProvider>
          <RegistrationContext.Provider value={registration}>
            {children}
          </RegistrationContext.Provider>
        </DeviceProvider>
      </AuthProvider>
    </ErrorProvider>
  );
}

/** Promise hops for the providers' restore -> list -> name chain to land. */
const SETTLE_TICKS = 50;

/**
 * Lets the providers' first async steps (the session restore above all) land
 * inside act. A test that asserts synchronously right after render otherwise
 * ends before they do, and they land outside act with a warning each.
 */
async function settleProviders(): Promise<void> {
  await act(async () => {
    for (let tick = 0; tick < SETTLE_TICKS; tick += 1) {
      await Promise.resolve();
    }
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  authService.getStoredToken.mockResolvedValue('stored-jwt');
  authService.getStoredUser.mockResolvedValue({
    user_id: 'user-1',
    email: 'dev@example.com',
    created_at: new Date().toISOString(),
    terms_version: TERMS_VERSION,
  });
  authService.getPreferences.mockResolvedValue(ALL_ON);
  authService.updatePreferences.mockResolvedValue(ALL_ON);
  deviceService.getWifiNetworkName.mockResolvedValue('Home-WiFi');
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
  alertService.getDeviceAlertLogs.mockResolvedValue({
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
  websocketService.onStatusUpdate.mockReturnValue(jest.fn());
  websocketService.onConnectionChange.mockReturnValue(jest.fn());
});

describe('usePreferences', () => {
  it('loads the stored preferences', async () => {
    authService.getPreferences.mockResolvedValue({
      ...ALL_ON,
      vibration_enabled: false,
    });

    const {result} = renderHook(() => usePreferences());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.preferences.vibration_enabled).toBe(false);
  });

  it('sends only the toggle that changed', async () => {
    const {result} = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.setPreference('sound_enabled', false);
    });

    // Sending all three would clobber a change made on another device.
    expect(authService.updatePreferences).toHaveBeenCalledWith({
      sound_enabled: false,
    });
  });

  it('reverts the toggle when the server refuses', async () => {
    authService.updatePreferences.mockRejectedValue([
      {code: 'SYS_001', message: 'Server unreachable'},
    ]);
    const {result} = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.setPreference('notifications_enabled', false);
    });

    expect(result.current.preferences.notifications_enabled).toBe(true);
  });

  it('resolves saved only once the server saved it (PLAY-024)', async () => {
    const {result} = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.setPreference('sound_enabled', false);
    });
    expect(outcome).toBe('saved');

    // No banner to show it in, so nothing has been said yet.
    authService.updatePreferences.mockRejectedValueOnce([
      {code: 'SYS_001', message: 'Server unreachable'},
    ]);
    await act(async () => {
      outcome = await result.current.setPreference('sound_enabled', true);
    });
    expect(outcome).toBe('failed');
  });

  it('resolves refused once the refusal is in the banner', async () => {
    const {result} = renderHook(() => usePreferences(), {wrapper: Providers});
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    authService.updatePreferences.mockRejectedValueOnce([
      {code: 'SYS_001', message: 'Server unreachable'},
    ]);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.setPreference('sound_enabled', false);
    });

    expect(outcome).toBe('refused');
  });

  it('resolves failed for an error that never reached the banner', async () => {
    const {result} = renderHook(() => usePreferences(), {wrapper: Providers});
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    authService.updatePreferences.mockRejectedValueOnce(new Error('boom'));

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current.setPreference('sound_enabled', false);
    });

    expect(outcome).toBe('failed');
  });

  it('keeps both of two quick toggles (PLAY-024)', async () => {
    const resolvers: ((value: typeof ALL_ON) => void)[] = [];
    authService.updatePreferences.mockImplementation(
      () =>
        new Promise(resolve => {
          resolvers.push(resolve);
        }),
    );
    const {result} = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // Both from the same render, as two taps before a re-render would be.
    const {setPreference} = result.current;
    let first: Promise<unknown> = Promise.resolve();
    let second: Promise<unknown> = Promise.resolve();
    act(() => {
      first = setPreference('sound_enabled', false);
      second = setPreference('vibration_enabled', false);
    });
    expect(result.current.preferences.sound_enabled).toBe(false);
    expect(result.current.preferences.vibration_enabled).toBe(false);

    // The second answer lands first, and neither undoes the other.
    await act(async () => {
      resolvers[1]({...ALL_ON, vibration_enabled: false});
      resolvers[0]({...ALL_ON, sound_enabled: false});
      await Promise.all([first, second]);
    });
    expect(result.current.preferences.sound_enabled).toBe(false);
    expect(result.current.preferences.vibration_enabled).toBe(false);
  });

  /** Holds each updatePreferences call until the test settles it. */
  function heldUpdates(): {
    resolve: (index: number, value: typeof ALL_ON) => void;
    reject: (index: number, reason: unknown) => void;
  } {
    const pending: {
      resolve: (value: typeof ALL_ON) => void;
      reject: (reason: unknown) => void;
    }[] = [];
    authService.updatePreferences.mockImplementation(
      () => new Promise((resolve, reject) => pending.push({resolve, reject})),
    );
    return {
      resolve: (index, value) => pending[index].resolve(value),
      reject: (index, reason) => pending[index].reject(reason),
    };
  }

  /** Two taps of one toggle from one render: off, then on again. */
  function tapTwice(
    setPreference: ReturnType<typeof usePreferences>['setPreference'],
  ): Promise<string>[] {
    const saves: Promise<string>[] = [];
    act(() => {
      saves.push(setPreference('sound_enabled', false));
      saves.push(setPreference('sound_enabled', true));
    });
    return saves;
  }

  it('keeps the newer of two taps on one toggle answered out of order', async () => {
    const updates = heldUpdates();
    const {result} = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const saves = tapTwice(result.current.setPreference);

    let outcomes: string[] = [];
    await act(async () => {
      updates.resolve(1, ALL_ON);
      updates.resolve(0, {...ALL_ON, sound_enabled: false});
      outcomes = await Promise.all(saves);
    });

    expect(result.current.preferences.sound_enabled).toBe(true);
    expect(outcomes).toEqual(['superseded', 'saved']);
  });

  it('ignores an older failure that lands after the newer save', async () => {
    const updates = heldUpdates();
    const {result} = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const saves = tapTwice(result.current.setPreference);

    let outcomes: string[] = [];
    await act(async () => {
      updates.resolve(1, ALL_ON);
      updates.reject(0, new Error('late'));
      outcomes = await Promise.all(saves);
    });

    expect(result.current.preferences.sound_enabled).toBe(true);
    expect(outcomes).toEqual(['superseded', 'saved']);
  });

  it('reverts the newest failure to the newest value the server confirmed', async () => {
    const updates = heldUpdates();
    const {result} = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const saves = tapTwice(result.current.setPreference);

    let outcomes: string[] = [];
    await act(async () => {
      updates.resolve(0, {...ALL_ON, sound_enabled: false});
      updates.reject(1, new Error('lost'));
      outcomes = await Promise.all(saves);
    });

    // The first tap was saved, so the server holds "off" now.
    expect(result.current.preferences.sound_enabled).toBe(false);
    expect(outcomes).toEqual(['superseded', 'failed']);
  });

  it('shows an older save that succeeds after the newer one failed', async () => {
    const updates = heldUpdates();
    const {result} = renderHook(() => usePreferences());
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const saves = tapTwice(result.current.setPreference);

    // The newer tap fails first and reverts to the last confirmed value.
    let newer = '';
    await act(async () => {
      updates.reject(1, new Error('lost'));
      newer = await saves[1];
    });
    expect(newer).toBe('failed');
    expect(result.current.preferences.sound_enabled).toBe(true);

    // Then the older tap lands: the server holds "off", so the screen must too.
    let older = '';
    await act(async () => {
      updates.resolve(0, {...ALL_ON, sound_enabled: false});
      older = await saves[0];
    });
    expect(older).toBe('superseded');
    expect(result.current.preferences.sound_enabled).toBe(false);

    // And a later failure reverts to it, not to the stale "on".
    await act(async () => {
      const third = result.current.setPreference('sound_enabled', true);
      updates.reject(2, new Error('lost'));
      await third;
    });
    expect(result.current.preferences.sound_enabled).toBe(false);
  });
});

describe('SettingsScreen preferences', () => {
  it('persists a toggle through the service', async () => {
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );
    const toggle = await screen.findByLabelText('Alert vibration');

    await act(async () => {
      fireEvent.press(toggle);
    });

    expect(authService.updatePreferences).toHaveBeenCalledWith({
      vibration_enabled: false,
    });
  });

  it('hides the sound and vibration rows when notifications are off', async () => {
    authService.getPreferences.mockResolvedValue({
      ...ALL_ON,
      notifications_enabled: false,
    });

    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    await screen.findByText('NOTIFICATIONS');
    await waitFor(() => expect(screen.queryByText('Sound')).toBeNull());
    // The push toggle is still sliding to off; unmounting stops it here
    // rather than letting a frame land after the test, outside act.
    screen.unmount();
  });

  it('says "Not saved" when a toggle fails with nothing in the banner', async () => {
    authService.updatePreferences.mockRejectedValueOnce(new Error('boom'));
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );
    const toggle = await screen.findByLabelText('Alert vibration');

    await act(async () => {
      fireEvent.press(toggle);
    });

    expect(
      await screen.findByText(NOTIFICATION_SETTINGS_STRINGS.SAVE_FAILED),
    ).toBeTruthy();
  });

  it('adds no toast to a refusal already in the banner', async () => {
    authService.updatePreferences.mockRejectedValueOnce([
      {code: 'SYS_001', message: 'Server unreachable'},
    ]);
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );
    const toggle = await screen.findByLabelText('Alert vibration');

    await act(async () => {
      fireEvent.press(toggle);
    });

    expect(await screen.findByText('Server unreachable')).toBeTruthy();
    expect(
      screen.queryByText(NOTIFICATION_SETTINGS_STRINGS.SAVE_FAILED),
    ).toBeNull();
  });
});

describe('useDeviceAlertHistory', () => {
  it('loads history for the device', async () => {
    alertService.getDeviceAlertLogs.mockResolvedValue({
      items: [
        {
          alert_id: 'a1',
          target_devices: ['device-1'],
          status: 'SENT',
          created_at: new Date().toISOString(),
        },
      ],
      pagination: {
        current_page: 1,
        total_pages: 1,
        total_count: 1,
        page_size: 20,
        has_next: false,
        has_prev: false,
      },
    });

    const {result} = renderHook(() => useDeviceAlertHistory('device-1'));

    await waitFor(() => expect(result.current.alerts).toHaveLength(1));
    expect(alertService.getDeviceAlertLogs).toHaveBeenCalledWith('device-1');
  });

  it('shows an empty list rather than taking over the screen on failure', async () => {
    alertService.getDeviceAlertLogs.mockRejectedValue([
      {code: 'SYS_001', message: 'Server unreachable'},
    ]);

    const {result} = renderHook(() => useDeviceAlertHistory('device-1'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.alerts).toEqual([]);
  });

  it('does not load until it has a device', () => {
    renderHook(() => useDeviceAlertHistory(null));

    expect(alertService.getDeviceAlertLogs).not.toHaveBeenCalled();
  });
});

describe('ProfileScreen change password', () => {
  it('submits the current and new password', async () => {
    authService.changePassword.mockResolvedValue(undefined);
    render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );

    fireEvent.changeText(
      screen.getByLabelText(PROFILE_STRINGS.CURRENT_LABEL),
      'OldPass123',
    );
    fireEvent.changeText(screen.getByLabelText(PROFILE_STRINGS.NEW_LABEL), 'NewPass1234');
    fireEvent.changeText(
      screen.getByLabelText(PROFILE_STRINGS.CONFIRM_LABEL),
      'NewPass1234',
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: PROFILE_STRINGS.SUBMIT}));
    });

    expect(authService.changePassword).toHaveBeenCalledWith({
      current_password: 'OldPass123',
      new_password: 'NewPass1234',
    });
  });

  async function submitPasswordChange(): Promise<void> {
    fireEvent.changeText(
      screen.getByLabelText(PROFILE_STRINGS.CURRENT_LABEL),
      'OldPass123',
    );
    fireEvent.changeText(screen.getByLabelText(PROFILE_STRINGS.NEW_LABEL), 'NewPass1234');
    fireEvent.changeText(
      screen.getByLabelText(PROFILE_STRINGS.CONFIRM_LABEL),
      'NewPass1234',
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: PROFILE_STRINGS.SUBMIT}));
    });
  }

  it('confirms the change and clears the form', async () => {
    authService.changePassword.mockResolvedValue(undefined);
    render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );

    await submitPasswordChange();

    expect(screen.getByText(PROFILE_STRINGS.CHANGED)).toBeTruthy();
    expect(screen.getByLabelText(PROFILE_STRINGS.CURRENT_LABEL).props.value).toBe('');
  });

  it('shows the server refusal and keeps what was typed', async () => {
    authService.changePassword.mockRejectedValue([
      {code: 'SYS_001', message: 'Server unreachable'},
    ]);
    render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );

    await submitPasswordChange();

    expect(screen.getByText('Server unreachable')).toBeTruthy();
    expect(screen.queryByText(PROFILE_STRINGS.CHANGED)).toBeNull();
    expect(screen.getByLabelText(PROFILE_STRINGS.CURRENT_LABEL).props.value).toBe(
      'OldPass123',
    );
  });

  it('says it could not change the password on an unexpected failure', async () => {
    authService.changePassword.mockRejectedValue(new Error('boom'));
    render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );

    await submitPasswordChange();

    expect(screen.getByText(PROFILE_STRINGS.CHANGE_FAILED)).toBeTruthy();
  });

  it('keeps submit disabled while the confirmation does not match', async () => {
    render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );
    await settleProviders();

    fireEvent.changeText(
      screen.getByLabelText(PROFILE_STRINGS.CURRENT_LABEL),
      'OldPass123',
    );
    fireEvent.changeText(screen.getByLabelText(PROFILE_STRINGS.NEW_LABEL), 'NewPass1234');
    fireEvent.changeText(
      screen.getByLabelText(PROFILE_STRINGS.CONFIRM_LABEL),
      'Different999',
    );

    expect(
      screen.getByRole('button', {name: PROFILE_STRINGS.SUBMIT}),
    ).toBeDisabled();
  });
});

describe('ForgotPasswordScreen', () => {
  it('requests a reset link', async () => {
    authService.forgotPassword.mockResolvedValue(undefined);
    render(
      <Providers>
        <ForgotPasswordScreen />
      </Providers>,
    );

    fireEvent.changeText(screen.getByTestId('forgot-email'), 'dev@example.com');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: FORGOT_PASSWORD_STRINGS.SUBMIT}));
    });

    expect(authService.forgotPassword).toHaveBeenCalledWith('dev@example.com');
    expect(screen.getByText(FORGOT_PASSWORD_STRINGS.SENT_TITLE)).toBeTruthy();
  });

  it('shows the same confirmation whether or not the address has an account', async () => {
    // The server answers identically either way; so must the screen.
    authService.forgotPassword.mockResolvedValue(undefined);
    render(
      <Providers>
        <ForgotPasswordScreen />
      </Providers>,
    );

    fireEvent.changeText(
      screen.getByTestId('forgot-email'),
      'ghost@example.com',
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: FORGOT_PASSWORD_STRINGS.SUBMIT}));
    });

    expect(screen.getByText(FORGOT_PASSWORD_STRINGS.SENT_TITLE)).toBeTruthy();
    expect(
      screen.getByText(
        'If ghost@example.com has an account, a reset link is on its way. The link works once and expires in an hour.',
      ),
    ).toBeTruthy();
  });

  it('validates the address before asking the server', async () => {
    render(
      <Providers>
        <ForgotPasswordScreen />
      </Providers>,
    );

    fireEvent.changeText(screen.getByTestId('forgot-email'), 'not-an-email');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: FORGOT_PASSWORD_STRINGS.SUBMIT}));
    });

    expect(screen.getByText('✗ Enter a valid email address')).toBeTruthy();
    expect(authService.forgotPassword).not.toHaveBeenCalled();
  });
});

/** Renders the screen, types `email` and asks for a reset link. */
async function requestResetFor(email: string): Promise<void> {
  render(
    <Providers>
      <ForgotPasswordScreen />
    </Providers>,
  );
  fireEvent.changeText(screen.getByTestId('forgot-email'), email);
  await act(async () => {
    fireEvent.press(screen.getByRole('button', {name: FORGOT_PASSWORD_STRINGS.SUBMIT}));
  });
}

describe('ForgotPasswordScreen when the request does not go through', () => {
  it.each([
    ['unreachable', 'SYS_001', 'Server unreachable'],
    ['rate limited', 'RATE_001', 'Too many requests'],
  ])(
    'stays on the form and shows why when the server is %s',
    async (_label, code, message) => {
      authService.forgotPassword.mockRejectedValue([{code, message}]);
      await requestResetFor('dev@example.com');

      expect(screen.queryByText(FORGOT_PASSWORD_STRINGS.SENT_TITLE)).toBeNull();
      expect(screen.getByText(message)).toBeTruthy();
      expect(
        screen.getByRole('button', {name: FORGOT_PASSWORD_STRINGS.SUBMIT}),
      ).not.toBeDisabled();
    },
  );

  it('marks the field when the server rejects the address', async () => {
    authService.forgotPassword.mockRejectedValue([
      {code: 'VAL_001', message: 'Invalid email', field: 'email'},
    ]);
    await requestResetFor('dev@example.com');

    expect(screen.queryByText(FORGOT_PASSWORD_STRINGS.SENT_TITLE)).toBeNull();
    expect(screen.getByText('✗ Invalid email')).toBeTruthy();
  });

  it('shows the generic banner when the request fails unexpectedly', async () => {
    authService.forgotPassword.mockRejectedValue(new Error('bug'));
    await requestResetFor('dev@example.com');

    expect(screen.queryByText(FORGOT_PASSWORD_STRINGS.SENT_TITLE)).toBeNull();
    expect(screen.getByText(ERROR_BOUNDARY_STRINGS.UNEXPECTED)).toBeTruthy();
  });
});

describe('sendAlert delivery reporting', () => {
  it('reports failure when no device was reached', async () => {
    // A 200 with success:true can still mean every push failed.
    alertService.sendAlert.mockResolvedValue({
      alert_id: 'alert-1',
      delivery_status: [
        {
          device_id: 'device-1',
          device_name: 'Phone',
          status: 'FAILED',
          error_code: 'ALERT_004',
        },
      ],
    });

    const {result} = renderHook(() => useAlerts(), {wrapper: Providers});

    let sent: string | undefined;
    await act(async () => {
      sent = await result.current.sendAlert(['device-1']);
    });
    expect(sent).toBe('failed');
  });

  it('reports success when at least one device was reached', async () => {
    alertService.sendAlert.mockResolvedValue({
      alert_id: 'alert-2',
      delivery_status: [
        {
          device_id: 'device-1',
          device_name: 'Phone',
          status: 'SENT',
          error_code: null,
        },
        {
          device_id: 'device-2',
          device_name: 'Tablet',
          status: 'FAILED',
          error_code: 'ALERT_004',
        },
      ],
    });

    const {result} = renderHook(() => useAlerts(), {wrapper: Providers});

    let sent: string | undefined;
    await act(async () => {
      sent = await result.current.sendAlert(['device-1', 'device-2']);
    });
    expect(sent).toBe('sent');
  });

  it('reports notifications off, not a failure, for a suppressed target', async () => {
    alertService.sendAlert.mockResolvedValue({
      alert_id: 'alert-3',
      status: 'FAILED',
      delivery_status: [
        {
          device_id: 'device-1',
          device_name: 'Phone',
          status: 'SUPPRESSED',
          error_code: 'ALERT_006',
        },
      ],
    });

    const {result} = renderHook(() => useAlerts(), {wrapper: Providers});

    let sent: string | undefined;
    await act(async () => {
      sent = await result.current.sendAlert(['device-1']);
    });
    expect(sent).toBe('suppressed');
  });
});

describe('system notification state', () => {
  afterEach(() => {
    registration.notificationStatus = 'granted';
  });

  it('shows the push toggle off while the system blocks notifications', async () => {
    registration.notificationStatus = 'blocked';
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    const subLabel = await screen.findByText(SETUP_STRINGS.SYSTEM_OFF_SUB);
    fireEvent.press(subLabel);
    expect(registration.fixNotifications).toHaveBeenCalled();
  });

  it('reports the system setting on the notification screen', async () => {
    registration.notificationStatus = 'denied';
    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );

    expect(
      await screen.findByText(SETUP_STRINGS.SYSTEM_NOTIFICATIONS),
    ).toBeTruthy();
    expect(screen.getByText(SETUP_STRINGS.SYSTEM_OFF)).toBeTruthy();
  });
});

describe('network name (FE-019)', () => {
  it('is read again once location is granted and the app returns', async () => {
    const {AppState} = require('react-native');
    let onChange: (state: string) => void = () => undefined;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type: unknown, listener: unknown) => {
        onChange = listener as (state: string) => void;
        return {remove: jest.fn()};
      });
    // First sign-in: the list loads before the location grant.
    deviceService.getWifiNetworkName.mockResolvedValue(null);
    const {result} = renderHook(() => useDevices(), {wrapper: Providers});
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.networkName).toBeNull();

    deviceService.getWifiNetworkName.mockResolvedValue('Home-WiFi');
    await act(async () => onChange('active'));

    await waitFor(() => expect(result.current.networkName).toBe('Home-WiFi'));
  });
});

describe('network name while offline', () => {
  it('is forgotten offline and read again on reconnecting', async () => {
    let isOnline = true;
    function Online({children}: {children: React.ReactNode}): React.JSX.Element {
      return (
        <ConnectivityContext.Provider
          value={{isConnected: isOnline, isOnline}}>
          <Providers>{children}</Providers>
        </ConnectivityContext.Provider>
      );
    }
    const {result, rerender} = renderHook(() => useDevices(), {
      wrapper: Online,
    });
    await waitFor(() => expect(result.current.networkName).toBe('Home-WiFi'));

    isOnline = false;
    rerender({});
    // The SSID read before may name a network this phone has left.
    expect(result.current.networkName).toBeNull();

    deviceService.getWifiNetworkName.mockResolvedValue('Cabin-WiFi');
    isOnline = true;
    rerender({});
    await waitFor(() =>
      expect(result.current.networkName).toBe('Cabin-WiFi'),
    );
  });
});

describe('NotificationSettingsScreen: keeping alerts ringing', () => {
  afterEach(() => {
    registration.deliveryChecks = null;
  });

  it('shows nothing about delivery where it does not apply', async () => {
    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );

    await screen.findByText(SETUP_STRINGS.SYSTEM_NOTIFICATIONS);
    expect(screen.queryByText(SETUP_STRINGS.HIBERNATION_ROW)).toBeNull();
  });

  it('explains app pausing and opens its setting (REL-014)', async () => {
    registration.deliveryChecks = {
      mayBePausedWhenUnused: true,
      hasDndAccess: false,
    };
    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText(SETUP_STRINGS.HIBERNATION_ROW));
    await waitFor(() => expect(registration.fixPausing).toHaveBeenCalled());
    // Do Not Disturb matters only to alerts that ring through silent mode.
    expect(screen.queryByText(SETUP_STRINGS.DND_ROW)).toBeNull();
  });

  it('offers Do Not Disturb access once alerts ring through silent', async () => {
    registration.deliveryChecks = {
      mayBePausedWhenUnused: false,
      hasDndAccess: false,
    };
    authService.getPreferences.mockResolvedValue({
      ...ALL_ON,
      alert_on_silent: true,
    });
    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );

    expect(await screen.findByText(SETUP_STRINGS.DND_EXPLAIN)).toBeTruthy();
    fireEvent.press(screen.getByText(SETUP_STRINGS.DND_ROW));
    await waitFor(() => expect(registration.allowDnd).toHaveBeenCalled());
  });

  it('does nothing on tap once Do Not Disturb access is granted', async () => {
    registration.deliveryChecks = {
      mayBePausedWhenUnused: false,
      hasDndAccess: true,
    };
    authService.getPreferences.mockResolvedValue({
      ...ALL_ON,
      alert_on_silent: true,
    });
    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText(SETUP_STRINGS.DND_ALLOWED));
    expect(registration.allowDnd).not.toHaveBeenCalled();
  });
});

describe('NotificationSettingsScreen', () => {
  it('starts from the stored value rather than a guess', async () => {
    authService.getPreferences.mockResolvedValue({
      ...ALL_ON,
      alert_on_silent: true,
    });

    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );

    const box = await screen.findByLabelText('Alert even on silent mode');
    await waitFor(() =>
      expect(box.props.accessibilityState.checked).toBe(true),
    );
  });

  it('saves nothing until the user asks', async () => {
    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );
    const box = await screen.findByLabelText('Alert even on silent mode');

    await act(async () => {
      fireEvent.press(box);
    });

    expect(authService.updatePreferences).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByText('Save'));
    });

    expect(authService.updatePreferences).toHaveBeenCalledWith({
      alert_on_silent: true,
    });
  });

  it('does not let a slow load undo an edit made in the meantime', async () => {
    // The stored value arrives after the first render.
    let resolveLoad: (value: typeof ALL_ON) => void = () => undefined;
    authService.getPreferences.mockReturnValue(
      new Promise<typeof ALL_ON>(resolve => {
        resolveLoad = resolve;
      }),
    );

    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );
    const box = await screen.findByLabelText('Alert even on silent mode');

    await act(async () => {
      fireEvent.press(box);
    });
    await act(async () => {
      resolveLoad({...ALL_ON, alert_on_silent: false});
    });

    expect(box.props.accessibilityState.checked).toBe(true);
  });
});

describe('SettingsScreen rows (R-008, FE-011)', () => {
  it('opens the register help from "How to register a device?"', async () => {
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText(HELP_STRINGS.REGISTER_ROW));

    expect(mockNavigate).toHaveBeenCalledWith('Help', {topic: 'register'});
  });

  it('makes "Manage guests" a button rather than a dead row', async () => {
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    const row = await screen.findByRole('button', {name: /Manage guests/});
    expect(() => fireEvent.press(row)).not.toThrow();
  });

  it('logs out once however often Confirm is tapped (PLAY-028)', async () => {
    let finish: () => void = () => undefined;
    authService.logout.mockReturnValue(
      new Promise<void>(resolve => {
        finish = resolve;
      }),
    );
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );
    fireEvent.press(await screen.findByText(LOGOUT_STRINGS.BUTTON));

    const confirms = screen.getAllByRole('button', {
      name: LOGOUT_STRINGS.CONFIRM,
    });
    await act(async () => {
      confirms.forEach(fireEvent.press);
      confirms.forEach(fireEvent.press);
    });

    expect(authService.logout).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });
});

describe('NotificationSettingsScreen Save (PLAY-024)', () => {
  /** Toggles the preference and taps Save. */
  async function editAndSave(): Promise<void> {
    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );
    fireEvent.press(await screen.findByLabelText('Alert even on silent mode'));
    await act(async () => {
      fireEvent.press(screen.getByText(NOTIFICATION_SETTINGS_STRINGS.SAVE));
    });
  }

  it('says a refusal once, in the banner, and keeps the edit', async () => {
    authService.updatePreferences.mockRejectedValueOnce([
      {code: 'SYS_001', message: 'Server unreachable'},
    ]);

    await editAndSave();

    expect(screen.getByText('Server unreachable')).toBeTruthy();
    expect(screen.queryByText(NOTIFICATION_SETTINGS_STRINGS.SAVED)).toBeNull();
    expect(
      screen.queryByText(NOTIFICATION_SETTINGS_STRINGS.SAVE_FAILED),
    ).toBeNull();
    // The edit is kept, so Save can be tried again.
    expect(
      screen.getByText(NOTIFICATION_SETTINGS_STRINGS.SAVE),
    ).not.toBeDisabled();
  });

  it('says "Not saved" for a failure nothing else has shown', async () => {
    authService.updatePreferences.mockRejectedValueOnce(new Error('boom'));

    await editAndSave();

    expect(screen.queryByText(NOTIFICATION_SETTINGS_STRINGS.SAVED)).toBeNull();
    expect(
      screen.getByText(NOTIFICATION_SETTINGS_STRINGS.SAVE_FAILED),
    ).toBeTruthy();
  });

  it('says "Saved" once the server saved it', async () => {
    await editAndSave();

    expect(screen.getByText(NOTIFICATION_SETTINGS_STRINGS.SAVED)).toBeTruthy();
  });

  it('opens the battery advice from Keep alerts ringing (PLAY-039)', async () => {
    registration.deliveryChecks = {
      mayBePausedWhenUnused: false,
      hasDndAccess: true,
    };
    render(
      <Providers>
        <NotificationSettingsScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText(HELP_STRINGS.BATTERY_ROW));

    expect(mockNavigate).toHaveBeenCalledWith('Help', {topic: 'battery'});
    registration.deliveryChecks = null;
  });
});

describe('HelpScreen', () => {
  afterEach(() => {
    mockRouteParams = {deviceId: 'device-1'};
  });

  it('shows how to register a device', async () => {
    mockRouteParams = {topic: 'register'};
    render(
      <Providers>
        <HelpScreen />
      </Providers>,
    );
    await settleProviders();

    expect(screen.getByText(REGISTER_HELP.title)).toBeTruthy();
    REGISTER_HELP.sections.forEach(section =>
      expect(screen.getByText(section.heading)).toBeTruthy(),
    );
    expect(screen.queryByText(HELP_STRINGS.OPEN_APP_SETTINGS)).toBeNull();
  });

  it('shows the battery advice with a way to the app settings', async () => {
    mockRouteParams = {topic: 'battery'};
    render(
      <Providers>
        <HelpScreen />
      </Providers>,
    );

    expect(screen.getByText(BATTERY_HELP.title)).toBeTruthy();
    expect(screen.getByText('Samsung')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText(HELP_STRINGS.OPEN_APP_SETTINGS));
    });
    expect(deviceService.openAppSettings).toHaveBeenCalled();
  });
});
