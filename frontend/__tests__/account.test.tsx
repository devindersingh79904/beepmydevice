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
import {DeviceProvider} from '../src/context/DeviceContext';
import {ErrorProvider} from '../src/context/ErrorContext';
import {
  RegistrationContext,
  type RegistrationContextValue,
} from '../src/context/RegistrationContext';
import {SETUP_STRINGS} from '../src/constants/strings';
import {useAlerts} from '../src/hooks/useAlerts';
import {useDeviceAlertHistory} from '../src/hooks/useDeviceAlertHistory';
import {useDevices} from '../src/hooks/useDevices';
import {usePreferences} from '../src/hooks/usePreferences';
import {ForgotPasswordScreen} from '../src/screens/AuthStack/ForgotPasswordScreen';
import {NotificationSettingsScreen} from '../src/screens/AppStack/NotificationSettingsScreen';
import {ProfileScreen} from '../src/screens/AppStack/ProfileScreen';
import {SettingsScreen} from '../src/screens/AppStack/SettingsScreen';

jest.mock('../src/services/auth');
jest.mock('../src/services/device');
jest.mock('../src/services/alert');
jest.mock('../src/services/websocket');
jest.mock('../src/services/notification');

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: jest.fn(),
    popTo: jest.fn(),
    goBack: jest.fn(),
  }),
  useRoute: () => ({params: {deviceId: 'device-1'}}),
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
      screen.getByLabelText('Current password'),
      'OldPass123',
    );
    fireEvent.changeText(screen.getByLabelText('New password'), 'NewPass1234');
    fireEvent.changeText(
      screen.getByLabelText('Confirm new password'),
      'NewPass1234',
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: 'Update password'}));
    });

    expect(authService.changePassword).toHaveBeenCalledWith({
      current_password: 'OldPass123',
      new_password: 'NewPass1234',
    });
  });

  it('keeps submit disabled while the confirmation does not match', async () => {
    render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );

    fireEvent.changeText(
      screen.getByLabelText('Current password'),
      'OldPass123',
    );
    fireEvent.changeText(screen.getByLabelText('New password'), 'NewPass1234');
    fireEvent.changeText(
      screen.getByLabelText('Confirm new password'),
      'Different999',
    );

    expect(
      screen.getByRole('button', {name: 'Update password'}),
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
      fireEvent.press(screen.getByRole('button', {name: 'Send reset link'}));
    });

    expect(authService.forgotPassword).toHaveBeenCalledWith('dev@example.com');
    expect(screen.getByText('Check your email')).toBeTruthy();
  });

  it('reports the same thing when the request fails', async () => {
    authService.forgotPassword.mockRejectedValue([
      {code: 'SYS_001', message: 'Server unreachable'},
    ]);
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
      fireEvent.press(screen.getByRole('button', {name: 'Send reset link'}));
    });

    // Anything else would leak whether the address has an account.
    expect(screen.getByText('Check your email')).toBeTruthy();
  });

  it('validates the address before asking the server', async () => {
    render(
      <Providers>
        <ForgotPasswordScreen />
      </Providers>,
    );

    fireEvent.changeText(screen.getByTestId('forgot-email'), 'not-an-email');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: 'Send reset link'}));
    });

    expect(screen.getByText('✗ Enter a valid email address')).toBeTruthy();
    expect(authService.forgotPassword).not.toHaveBeenCalled();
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

    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendAlert(['device-1']);
    });
    expect(sent).toBe(false);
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

    let sent: boolean | undefined;
    await act(async () => {
      sent = await result.current.sendAlert(['device-1', 'device-2']);
    });
    expect(sent).toBe(true);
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
    expect(registration.fixPausing).toHaveBeenCalled();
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
    expect(registration.allowDnd).toHaveBeenCalled();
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
