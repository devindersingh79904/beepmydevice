import {TERMS_VERSION} from '../src/constants/legal';
import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react-native';

import {DeviceCard} from '../src/components/DeviceCard';
import {ErrorAlert} from '../src/components/ErrorAlert';
import {AuthProvider} from '../src/context/AuthContext';
import {
  RegistrationContext,
  type RegistrationContextValue,
} from '../src/context/RegistrationContext';
import {DeviceProvider} from '../src/context/DeviceContext';
import {ErrorProvider} from '../src/context/ErrorContext';
import {DashboardScreen} from '../src/screens/AppStack/DashboardScreen';
import {LoginScreen} from '../src/screens/AuthStack/LoginScreen';
import type {Device} from '../src/types/device';
import {
  DEVICE_STRINGS,
  LOGIN_STRINGS,
  SETUP_STRINGS,
} from '../src/constants/strings';
import {ERROR_AUTO_CLOSE_MS} from '../src/utils/constants';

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
  useRoute: () => ({params: {}}),
}));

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
    status: 'ONLINE',
    last_heartbeat: new Date().toISOString(),
    created_at: new Date().toISOString(),
    is_guest: false,
    ...overrides,
  };
}

let registration: RegistrationContextValue;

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
  registration = {
    deviceId: null,
    needsInvite: false,
    locationIssue: null,
    fixLocation: jest.fn(async () => undefined),
    joinWithCode: jest.fn(),
    claimThisWifi: jest.fn(),
    reregister: jest.fn(),
    isNetworkAdmin: null,
    notificationStatus: 'granted',
    fixNotifications: jest.fn(async () => undefined),
    deliveryChecks: null,
    fixPausing: jest.fn(async () => undefined),
    allowDnd: jest.fn(async () => undefined),
  };
  authService.getStoredToken.mockResolvedValue('stored-jwt');
  authService.getStoredUser.mockResolvedValue({
    user_id: 'user-1',
    email: 'dev@example.com',
    created_at: new Date().toISOString(),
    terms_version: TERMS_VERSION,
  });
  deviceService.getWifiNetworkName.mockResolvedValue('Home-WiFi');
  authService.getPreferences.mockResolvedValue({
    notifications_enabled: true,
    sound_enabled: true,
    vibration_enabled: true,
    alert_on_silent: false,
  });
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
  websocketService.onStatusUpdate.mockReturnValue(jest.fn());
  websocketService.onConnectionChange.mockReturnValue(jest.fn());
});

describe('DeviceCard', () => {
  it('keeps the alert button live for an OFFLINE device', () => {
    render(
      <DeviceCard
        device={buildDevice({status: 'OFFLINE'})}
        onPress={jest.fn()}
        onSendAlert={jest.fn()}
      />,
    );

    expect(screen.getByRole('button', {name: 'Send alert'})).toBeEnabled();
  });

  it('disables the alert button for a device on another network', () => {
    render(
      <DeviceCard
        device={buildDevice({status: 'UNKNOWN'})}
        onPress={jest.fn()}
        onSendAlert={jest.fn()}
      />,
    );

    expect(
      screen.getByRole('button', {name: 'Device is on another network'}),
    ).toBeDisabled();
  });

  it('disables the alert button for an UNKNOWN device', () => {
    render(
      <DeviceCard
        device={buildDevice({status: 'UNKNOWN'})}
        onPress={jest.fn()}
        onSendAlert={jest.fn()}
      />,
    );

    expect(
      screen.getByRole('button', {name: 'Device is on another network'}),
    ).toBeDisabled();
  });

  it('hides the battery indicator when battery_level is null', () => {
    render(
      <DeviceCard
        device={buildDevice({battery_level: null})}
        onPress={jest.fn()}
        onSendAlert={jest.fn()}
      />,
    );

    expect(screen.queryByText(/Battery:/)).toBeNull();
  });

  it('opens the device when the card body is pressed', () => {
    const onPress = jest.fn();
    render(
      <DeviceCard
        device={buildDevice()}
        onPress={onPress}
        onSendAlert={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByLabelText('Pixel 8, Online'));

    expect(onPress).toHaveBeenCalledWith('device-1');
  });

  it('sends an alert for an ONLINE owned device', () => {
    const onSendAlert = jest.fn();
    render(
      <DeviceCard
        device={buildDevice()}
        onPress={jest.fn()}
        onSendAlert={onSendAlert}
      />,
    );

    fireEvent.press(screen.getByRole('button', {name: 'Send alert'}));

    expect(onSendAlert).toHaveBeenCalledWith('device-1');
  });

  it('badges a guest but still lets the admin alert it', () => {
    const onSendAlert = jest.fn();
    render(
      <DeviceCard
        device={buildDevice({is_guest: true, status: 'ONLINE'})}
        onPress={jest.fn()}
        onSendAlert={onSendAlert}
      />,
    );

    expect(screen.getByText(DEVICE_STRINGS.GUEST)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', {name: 'Send alert'}));

    expect(onSendAlert).toHaveBeenCalledWith('device-1');
  });

  it('refuses to alert a guest that moved to another network', () => {
    render(
      <DeviceCard
        device={buildDevice({is_guest: true, status: 'UNKNOWN'})}
        onPress={jest.fn()}
        onSendAlert={jest.fn()}
      />,
    );

    expect(
      screen.getByRole('button', {name: 'Device is on another network'}),
    ).toBeDisabled();
  });
});

describe('ErrorAlert', () => {
  it('renders every error in the array, not just the first', () => {
    render(
      <ErrorAlert
        errors={[
          {code: 'VAL_003', message: 'Enter a valid email address'},
          {code: 'VAL_004', message: 'Password is too weak'},
        ]}
        onDismiss={jest.fn()}
      />,
    );

    expect(screen.getByText('Enter a valid email address')).toBeTruthy();
    expect(screen.getByText('Password is too weak')).toBeTruthy();
  });

  it('dismisses itself after the auto-close delay', () => {
    jest.useFakeTimers();
    const onDismiss = jest.fn();
    render(
      <ErrorAlert
        errors={[{code: 'SYS_001', message: 'Something broke'}]}
        onDismiss={onDismiss}
      />,
    );

    act(() => {
      jest.advanceTimersByTime(ERROR_AUTO_CLOSE_MS);
    });

    expect(onDismiss).toHaveBeenCalled();
    jest.useRealTimers();
  });

  it('can be dismissed manually before the delay elapses', () => {
    const onDismiss = jest.fn();
    render(
      <ErrorAlert
        errors={[{code: 'SYS_001', message: 'Something broke'}]}
        onDismiss={onDismiss}
      />,
    );

    fireEvent.press(screen.getByLabelText('Dismiss error'));

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('LoginScreen', () => {
  it('shows VAL_ errors inline on their fields', async () => {
    render(
      <Providers>
        <LoginScreen />
      </Providers>,
    );

    fireEvent.changeText(screen.getByTestId('login-email'), 'not-an-email');
    fireEvent.changeText(screen.getByTestId('login-password'), 'secret123');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: LOGIN_STRINGS.SUBMIT}));
    });

    expect(screen.getByText('✗ Enter a valid email address')).toBeTruthy();
  });

  it('shows non-validation errors in the banner', async () => {
    render(
      <Providers>
        <LoginScreen />
      </Providers>,
    );

    authService.login.mockRejectedValue([
      {code: 'AUTH_001', message: 'Invalid email or password'},
    ]);
    fireEvent.changeText(screen.getByTestId('login-email'), 'dev@example.com');
    fireEvent.changeText(
      screen.getByTestId('login-password'),
      'wrong-password',
    );
    await act(async () => {
      fireEvent.press(screen.getByRole('button', {name: LOGIN_STRINGS.SUBMIT}));
    });

    expect(await screen.findByText('Invalid email or password')).toBeTruthy();
  });

  it('tells a signed-out guest what stops it ringing, below the form', async () => {
    registration.deviceId = 'guest-row';
    registration.notificationStatus = 'blocked';
    registration.locationIssue = 'denied';
    render(
      <Providers>
        <LoginScreen />
      </Providers>,
    );

    await screen.findByTestId('login-guest-notices');
    expect(screen.getByText(SETUP_STRINGS.NOTIFICATIONS_OFF_TITLE)).toBeTruthy();
    expect(screen.getByText(SETUP_STRINGS.LOCATION_OFF_TITLE)).toBeTruthy();
    // After the form in the tree, so one appearing never moves a field.
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf('login-guest-notices')).toBeGreaterThan(
      tree.indexOf('login-password'),
    );

    fireEvent.press(screen.getByRole('button', {name: SETUP_STRINGS.LOCATION_ALLOW}));
    await act(async () => undefined);
    expect(registration.fixLocation).toHaveBeenCalled();
  });

  it('shows no notices to a phone that is not a guest', async () => {
    registration.notificationStatus = 'blocked';
    render(
      <Providers>
        <LoginScreen />
      </Providers>,
    );

    await act(async () => undefined);
    expect(screen.queryByTestId('login-guest-notices')).toBeNull();
    expect(screen.queryByText(SETUP_STRINGS.NOTIFICATIONS_OFF_TITLE)).toBeNull();
  });
});

describe('DashboardScreen', () => {
  it('renders a device for every row returned', async () => {
    deviceService.listDevices.mockResolvedValue({
      items: [
        buildDevice({device_id: 'd1', device_name: 'Pixel 8'}),
        buildDevice({device_id: 'd2', device_name: 'MacBook Pro'}),
      ],
      pagination: {
        current_page: 1,
        total_pages: 1,
        total_count: 2,
        page_size: 20,
        has_next: false,
        has_prev: false,
      },
    });

    render(
      <Providers>
        <DashboardScreen />
      </Providers>,
    );

    expect(await screen.findByText('Pixel 8')).toBeTruthy();
    expect(screen.getByText('MacBook Pro')).toBeTruthy();
  });

  it('sends Alert All to all alertable devices and excludes UNKNOWN (BMD-3)', async () => {
    const alertService = require('../src/services/alert');
    alertService.sendAlert = jest.fn().mockResolvedValue({
      alert_id: 'a1',
      status: 'SENT',
      deliveries: [],
    });
    deviceService.listDevices.mockResolvedValue({
      items: [
        buildDevice({device_id: 'd1', device_name: 'Pixel 8', status: 'ONLINE'}),
        buildDevice({device_id: 'd2', device_name: 'iPad', status: 'OFFLINE'}),
        buildDevice({device_id: 'd3', device_name: 'Away Phone', status: 'UNKNOWN'}),
      ],
      pagination: {
        current_page: 1,
        total_pages: 1,
        total_count: 3,
        page_size: 20,
        has_next: false,
        has_prev: false,
      },
    });

    render(
      <Providers>
        <DashboardScreen />
      </Providers>,
    );

    const alertAllBtn = await screen.findByText('Alert All');
    await act(async () => {
      fireEvent.press(alertAllBtn);
    });
    expect(alertService.sendAlert).toHaveBeenCalledWith({
      device_ids: ['d1', 'd2'],
    });
  });

  it('disables Alert All when no alertable devices exist (BMD-3)', async () => {
    deviceService.listDevices.mockResolvedValue({
      items: [
        buildDevice({device_id: 'd3', device_name: 'Away Phone', status: 'UNKNOWN'}),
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

    render(
      <Providers>
        <DashboardScreen />
      </Providers>,
    );

    const alertAllBtn = await screen.findByRole('button', {name: 'Alert All'});
    expect(alertAllBtn.props.accessibilityState?.disabled).toBe(true);
  });

  it.each([
    [true, true],
    [null, true],
    [false, false],
  ])(
    'offers Scan when the network admin flag is %p: %p (FE-014)',
    async (isNetworkAdmin, shown) => {
      registration.isNetworkAdmin = isNetworkAdmin;
      render(
        <Providers>
          <DashboardScreen />
        </Providers>,
      );

      await screen.findByText('No devices found');
      expect(screen.queryByText('Scan this WiFi') !== null).toBe(shown);
    },
  );

  it('shows why the server refused a scan (FE-014)', async () => {
    jest.spyOn(require('../src/services/discovery'), 'scanNetwork')
      .mockResolvedValue([]);
    deviceService.getWifiMacAddress.mockResolvedValue('00:1A:2B:3C:4D:5E');
    deviceService.submitScan.mockRejectedValue([
      {code: 'AUTH_004', message: 'Only the network admin can scan'},
    ]);
    render(
      <Providers>
        <DashboardScreen />
      </Providers>,
    );

    // Found outside act: a findBy* inside one turns act's environment off
    // while act is still open, and React warns on every update.
    const scan = await screen.findByText('Scan this WiFi');
    await act(async () => {
      fireEvent.press(scan);
    });

    expect(
      await screen.findByText('Only the network admin can scan'),
    ).toBeTruthy();
  });

  it('submits no scan when both discovery methods failed', async () => {
    jest.spyOn(require('../src/services/discovery'), 'scanNetwork')
      .mockRejectedValue(new Error('mDNS unavailable'));
    deviceService.getWifiMacAddress.mockResolvedValue('00:1A:2B:3C:4D:5E');
    render(
      <Providers>
        <DashboardScreen />
      </Providers>,
    );

    const scan = await screen.findByText('Scan this WiFi');
    await act(async () => {
      fireEvent.press(scan);
    });

    expect(deviceService.submitScan).not.toHaveBeenCalled();
  });

  it('shows the disconnected indicator when the socket drops', async () => {
    let notifyConnection: ((connected: boolean) => void) | null = null;
    websocketService.onConnectionChange.mockImplementation(callback => {
      notifyConnection = callback;
      return jest.fn();
    });

    render(
      <Providers>
        <DashboardScreen />
      </Providers>,
    );
    await act(async () => {
      notifyConnection?.(true);
    });

    await act(async () => {
      notifyConnection?.(false);
    });

    // Beside the count, which stays visible (FE-018).
    expect(screen.getByText(/0 of 0 devices online · Reconnecting…/)).toBeTruthy();
  });
});
