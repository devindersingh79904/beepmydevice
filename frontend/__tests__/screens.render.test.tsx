/** Render checks for screens with no behaviour of their own; see screens.test.tsx. */

import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import {
  getLegalDocument,
  TERMS_VERSION,
  type LegalDocumentId,
} from '../src/constants/legal';
import {AuthProvider} from '../src/context/AuthContext';
import {ConnectivityContext} from '../src/context/ConnectivityContext';
import {ConsentProvider} from '../src/context/ConsentContext';
import {DeviceProvider} from '../src/context/DeviceContext';
import {ErrorProvider} from '../src/context/ErrorContext';
import {RegistrationContext} from '../src/context/RegistrationContext';
import {DashboardScreen} from '../src/screens/AppStack/DashboardScreen';
import {DeviceDetailScreen} from '../src/screens/AppStack/DeviceDetailScreen';
import {LegalDocumentScreen} from '../src/screens/AppStack/LegalDocumentScreen';
import {ProfileScreen} from '../src/screens/AppStack/ProfileScreen';
import {SettingsScreen} from '../src/screens/AppStack/SettingsScreen';
import {
  RegisterScreen,
  scorePassword,
} from '../src/screens/AuthStack/RegisterScreen';
import {SplashScreen} from '../src/screens/AuthStack/SplashScreen';
import {
  DASHBOARD_STRINGS,
  DEVICE_DETAIL_STRINGS,
  NETWORK_STRINGS,
  OFFLINE_STRINGS,
  SPLASH_STRINGS,
} from '../src/constants/strings';
import type {Device} from '../src/types/device';
import type {NetworkRecord} from '../src/types/network';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  STORAGE_KEYS,
  STRONG_PASSWORD_LENGTH,
} from '../src/utils/constants';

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
let mockRouteParams: Record<string, unknown> = {deviceId: 'device-1'};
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
const deviceService = require('../src/services/device') as jest.Mocked<
  typeof import('../src/services/device')
>;
const alertService = require('../src/services/alert') as jest.Mocked<
  typeof import('../src/services/alert')
>;
const networkService = require('../src/services/network') as jest.Mocked<
  typeof import('../src/services/network')
>;
const websocketService = require('../src/services/websocket') as jest.Mocked<
  typeof import('../src/services/websocket')
>;

/** GET /networks/current for an admin; `is_admin: false` for a member. */
const ADMIN_NETWORK: NetworkRecord = {
  wifi_id: 'wifi-1',
  name: 'Home',
  ssid: 'HomeWiFi',
  bssids: ['AA:BB:CC:DD:EE:FF'],
  is_admin: true,
  member_count: 2,
  created_at: '2026-01-01T00:00:00Z',
};

function mockMember(): void {
  networkService.getCurrentNetwork.mockResolvedValue({
    ...ADMIN_NETWORK,
    is_admin: false,
  });
}

function buildDevice(overrides: Partial<Device> = {}): Device {
  return {
    device_id: 'device-1',
    device_name: 'Pixel 8',
    device_type: 'android',
    device_os_version: 'Android 14',
    battery_level: 72,
    status: 'ONLINE',
    last_heartbeat: new Date().toISOString(),
    created_at: new Date().toISOString(),
    is_guest: false,
    ...overrides,
  };
}

const registration = {
  needsInvite: false,
  locationIssue: null,
  fixLocation: jest.fn(),
  deviceId: null,
  notificationStatus: 'granted' as const,
  fixNotifications: jest.fn(),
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
      <ConsentProvider>
        <AuthProvider>
          <DeviceProvider>
            <RegistrationContext.Provider value={registration}>
              {children}
            </RegistrationContext.Provider>
          </DeviceProvider>
        </AuthProvider>
      </ConsentProvider>
    </ErrorProvider>
  );
}

/** Lets the providers finish restoring inside act() (PLAY-044). */
async function settle(): Promise<void> {
  await act(async () => {
    for (let tick = 0; tick < 20; tick += 1) {
      await Promise.resolve();
    }
  });
}

function mockList(items: Device[]): void {
  deviceService.listDevices.mockResolvedValue({
    items,
    pagination: {
      current_page: 1,
      total_pages: 1,
      total_count: items.length,
      page_size: 20,
      has_next: false,
      has_prev: false,
    },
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
  deviceService.getWifiNetworkName.mockResolvedValue('Home-WiFi');
  authService.getPreferences.mockResolvedValue({
    notifications_enabled: true,
    sound_enabled: true,
    vibration_enabled: true,
    alert_on_silent: false,
  });
  mockList([]);
  networkService.getCurrentNetwork.mockResolvedValue(ADMIN_NETWORK);
  websocketService.onStatusUpdate.mockReturnValue(jest.fn());
  websocketService.onConnectionChange.mockReturnValue(jest.fn());
});

describe('SplashScreen', () => {
  it('shows the wordmark and tagline', () => {
    render(<SplashScreen />);

    expect(screen.getByText(SPLASH_STRINGS.TITLE)).toBeTruthy();
    expect(screen.getByText(SPLASH_STRINGS.TAGLINE)).toBeTruthy();
  });
});

describe('scorePassword', () => {
  it('scores validity before length, so an over-long password is weak', () => {
    expect(scorePassword('')).toBe(0);
    expect(scorePassword('x'.repeat(MIN_PASSWORD_LENGTH - 1))).toBe(1);
    expect(scorePassword('x'.repeat(MIN_PASSWORD_LENGTH))).toBe(2);
    expect(scorePassword('x'.repeat(STRONG_PASSWORD_LENGTH))).toBe(3);
    expect(scorePassword('x'.repeat(MAX_PASSWORD_LENGTH))).toBe(3);
    expect(scorePassword('x'.repeat(MAX_PASSWORD_LENGTH + 1))).toBe(1);
  });
});

describe('RegisterScreen', () => {
  it('renders the form', async () => {
    render(
      <Providers>
        <RegisterScreen />
      </Providers>,
    );
    await settle();

    // "Create account" is both heading and button; the subtitle is unique.
    expect(screen.getByText('One account, all your devices')).toBeTruthy();
    expect(screen.getByTestId('register-email')).toBeTruthy();
  });

  it('disables submit until the form is valid', async () => {
    render(
      <Providers>
        <RegisterScreen />
      </Providers>,
    );
    await settle();

    expect(screen.getByRole('button', {name: 'Create account'})).toBeDisabled();
  });

  it('keeps submit disabled until the policy is agreed to', async () => {
    render(
      <Providers>
        <RegisterScreen />
      </Providers>,
    );
    await settle();

    fireEvent.changeText(screen.getByTestId('register-email'), 'a@b.com');
    fireEvent.changeText(
      screen.getByTestId('register-password'),
      'sup3rsecret',
    );
    fireEvent.changeText(
      screen.getByTestId('register-confirmation'),
      'sup3rsecret',
    );

    const submit = screen.getByRole('button', {name: 'Create account'});
    expect(submit).toBeDisabled();

    fireEvent.press(
      screen.getByRole('checkbox', {
        name: 'I have read and accept the Terms of Service and Privacy Policy',
      }),
    );
    expect(submit).not.toBeDisabled();
  });

  it('cannot submit a password longer than the API accepts', async () => {
    render(
      <Providers>
        <RegisterScreen />
      </Providers>,
    );
    await settle();
    const tooLong = 'x'.repeat(MAX_PASSWORD_LENGTH + 1);

    fireEvent.changeText(screen.getByTestId('register-email'), 'a@b.com');
    fireEvent.changeText(screen.getByTestId('register-password'), tooLong);
    fireEvent.changeText(screen.getByTestId('register-confirmation'), tooLong);
    fireEvent.press(
      screen.getByRole('checkbox', {
        name: 'I have read and accept the Terms of Service and Privacy Policy',
      }),
    );

    expect(screen.getByText('Weak')).toBeTruthy();
    expect(screen.queryByText('Strong')).toBeNull();
    const submit = screen.getByRole('button', {name: 'Create account'});
    expect(submit).toBeDisabled();
    fireEvent.press(submit);
    expect(authService.register).not.toHaveBeenCalled();
    // The fields also stop the typing at the cap.
    expect(screen.getByTestId('register-password').props.maxLength).toBe(
      MAX_PASSWORD_LENGTH,
    );
    expect(screen.getByTestId('register-confirmation').props.maxLength).toBe(
      MAX_PASSWORD_LENGTH,
    );
  });

  it('does not ask a guest that accepted on Join network to tick the box again', async () => {
    await AsyncStorage.setItem(
      STORAGE_KEYS.TERMS_ACCEPTED_VERSION,
      JSON.stringify(TERMS_VERSION),
    );
    authService.getStoredToken.mockResolvedValue(null);
    authService.getStoredUser.mockResolvedValue(null);
    authService.register.mockResolvedValue({
      user_id: 'user-1',
      token: 'jwt',
      token_type: 'bearer',
      expires_at: '',
      refresh_token: 'refresh',
      refresh_expires_at: '',
      terms_version: TERMS_VERSION,
    });
    render(
      <Providers>
        <RegisterScreen />
      </Providers>,
    );

    expect(await screen.findByTestId('terms-already-accepted')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.changeText(screen.getByTestId('register-email'), 'a@b.com');
    fireEvent.changeText(
      screen.getByTestId('register-password'),
      'sup3rsecret',
    );
    fireEvent.changeText(
      screen.getByTestId('register-confirmation'),
      'sup3rsecret',
    );
    const submit = screen.getByRole('button', {name: 'Create account'});
    expect(submit).not.toBeDisabled();

    await act(async () => {
      fireEvent.press(submit);
    });

    // The account still records the version this install accepted.
    expect(authService.register).toHaveBeenCalledWith(
      expect.objectContaining({terms_version: TERMS_VERSION}),
    );
    await AsyncStorage.clear();
  });
});

describe('LegalDocumentScreen', () => {
  function renderDocument(document: LegalDocumentId): void {
    mockRouteParams = {document};
    // Reads no context: no providers, so no async restore to wait out.
    render(<LegalDocumentScreen />);
  }

  afterEach(() => {
    mockRouteParams = {deviceId: 'device-1'};
  });

  it('renders every section of the privacy policy from the single source', () => {
    renderDocument('privacy');

    for (const section of getLegalDocument('privacy').sections) {
      expect(screen.getByText(section.heading)).toBeTruthy();
    }
    expect(screen.queryByText(/\{\{/)).toBeNull();
  });

  it('names what the app really collects', () => {
    renderDocument('privacy');

    expect(screen.getAllByText(/SSID/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ANDROID_ID/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/IP addresses/).length).toBeGreaterThan(0);
    // The retention the server enforces (ALERT_LOG_RETENTION_DAYS); the
    // backend's test_terms.py fails if the two drift.
    expect(screen.getByText(/Alert history: 90 days/)).toBeTruthy();
  });

  it('shows the version and date it was last updated', () => {
    renderDocument('terms');

    expect(
      screen.getByText(new RegExp(`Version ${TERMS_VERSION}`)),
    ).toBeTruthy();
    expect(screen.getByText('Terms of Service')).toBeTruthy();
  });
});
describe('DashboardScreen', () => {
  it('shows the empty state when the network has no devices', async () => {
    render(
      <Providers>
        <DashboardScreen />
      </Providers>,
    );

    expect(await screen.findByText('No devices found')).toBeTruthy();
  });

  it('names the WiFi in the header while online', async () => {
    render(
      <Providers>
        <DashboardScreen />
      </Providers>,
    );

    expect(await screen.findByText('Home-WiFi')).toBeTruthy();
  });

  it('says No connection in the header offline, not the last SSID', async () => {
    render(
      <ConnectivityContext.Provider value={{isConnected: false, isOnline: false}}>
        <Providers>
          <DashboardScreen />
        </Providers>
      </ConnectivityContext.Provider>,
    );

    expect(await screen.findByText('No devices found')).toBeTruthy();
    await waitFor(() =>
      expect(deviceService.getWifiNetworkName).toHaveBeenCalled(),
    );
    expect(screen.queryByText('Home-WiFi')).toBeNull();
    expect(screen.queryByText(DASHBOARD_STRINGS.FINDING_NETWORK)).toBeNull();
    // The header and the offline banner both say it.
    expect(
      screen.getAllByText(OFFLINE_STRINGS.TITLE).length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe('DeviceDetailScreen', () => {
  it('shows the device and its alert history placeholder', async () => {
    mockList([buildDevice()]);

    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    expect(await screen.findByText('Alert history')).toBeTruthy();
    expect(screen.getByText('No alerts sent yet')).toBeTruthy();
    expect(screen.getByText('72%')).toBeTruthy();
  });

  it("shows this device's own outcome in its history (FEAT-005)", async () => {
    mockList([buildDevice()]);
    alertService.getDeviceAlertLogs.mockResolvedValue({
      items: [
        {
          alert_id: 'a1',
          target_devices: ['device-1', 'device-2'],
          status: 'SENT',
          created_at: new Date().toISOString(),
          deliveries: [
            {
              device_id: 'device-1',
              status: 'RECEIVED',
              error_code: null,
              received_at: new Date().toISOString(),
            },
            {
              device_id: 'device-2',
              status: 'FAILED',
              error_code: 'ALERT_004',
              received_at: null,
            },
          ],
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

    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    expect(await screen.findByText('✓ Received')).toBeTruthy();
    expect(screen.queryByText('✗ Failed')).toBeNull();
  });

  it('says notifications are off when the alert was suppressed (ALERT_006)', async () => {
    mockList([buildDevice()]);
    alertService.sendAlert.mockResolvedValue({
      alert_id: 'a2',
      status: 'FAILED',
      delivery_status: [
        {
          device_id: 'device-1',
          device_name: 'Pixel 8',
          status: 'SUPPRESSED',
          error_code: 'ALERT_006',
        },
      ],
    });
    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText('Send alert'));
    await act(async () => {
      screen.getAllByText('Send alert').forEach(fireEvent.press);
    });

    expect(
      await screen.findByText(
        'Notifications are off on that device, so it was not beeped',
      ),
    ).toBeTruthy();
  });

  it('offers Remove guest, and still offers to alert the guest', async () => {
    mockList([buildDevice({is_guest: true, status: 'ONLINE'})]);

    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    expect(await screen.findByText('Remove guest')).toBeTruthy();
    expect(screen.getByText('Send alert')).toBeTruthy();
    expect(screen.queryByText('Remove device')).toBeNull();
  });

  it('warns that a removed guest needs a new invite to rejoin (D1)', async () => {
    mockList([buildDevice({is_guest: true})]);
    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText('Remove guest'));

    expect(
      screen.getAllByText(DEVICE_DETAIL_STRINGS.REMOVE_GUEST_MESSAGE).length,
    ).toBeGreaterThan(0);
    expect(DEVICE_DETAIL_STRINGS.REMOVE_GUEST_MESSAGE).toMatch(
      /new invite code/,
    );
  });

  it("warns that removing a member's device expels the member", async () => {
    mockList([buildDevice()]);
    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText('Remove device'));

    expect(
      screen.getAllByText(DEVICE_DETAIL_STRINGS.REMOVE_DEVICE_MESSAGE).length,
    ).toBeGreaterThan(0);
    // What device_service.remove_device does to an invited member's device.
    expect(DEVICE_DETAIL_STRINGS.REMOVE_DEVICE_MESSAGE).toMatch(
      /that member and all of their devices leave the network/,
    );
    expect(DEVICE_DETAIL_STRINGS.REMOVE_DEVICE_MESSAGE).toMatch(
      /new invite code/,
    );
  });

  it('loads the network record once, for the admin gate', async () => {
    mockList([buildDevice()]);
    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    expect(await screen.findByText('Remove device')).toBeTruthy();
    expect(networkService.getCurrentNetwork).toHaveBeenCalledTimes(1);
  });

  it('offers a member no Remove device (admin-only in the API)', async () => {
    mockMember();
    mockList([buildDevice()]);
    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    await waitFor(() =>
      expect(networkService.getCurrentNetwork).toHaveBeenCalled(),
    );
    await settle();
    expect(screen.getByText('Send alert')).toBeTruthy();
    expect(screen.queryByText('Remove device')).toBeNull();
  });

  it('offers a member no Remove guest, but still the alert', async () => {
    mockMember();
    mockList([buildDevice({is_guest: true})]);
    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    await waitFor(() =>
      expect(networkService.getCurrentNetwork).toHaveBeenCalled(),
    );
    await settle();
    expect(screen.getByText('Send alert')).toBeTruthy();
    expect(screen.queryByText('Remove guest')).toBeNull();
  });

  it('hides Remove while the network record is still loading', async () => {
    networkService.getCurrentNetwork.mockReturnValue(new Promise(() => {}));
    mockList([buildDevice()]);
    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    expect(await screen.findByText('Send alert')).toBeTruthy();
    await settle();
    expect(screen.queryByText('Remove device')).toBeNull();
  });

  it('reports a device that has left the network', async () => {
    mockList([]);

    render(
      <Providers>
        <DeviceDetailScreen />
      </Providers>,
    );

    await waitFor(() =>
      expect(
        screen.getByText('This device is no longer on the network.'),
      ).toBeTruthy(),
    );
  });
});

describe('SettingsScreen', () => {
  it('lists the settings sections', async () => {
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    expect(await screen.findByText('ACCOUNT')).toBeTruthy();
    expect(screen.getByText('NOTIFICATIONS')).toBeTruthy();
    expect(screen.getByText('Log out')).toBeTruthy();
  });

  it('says so when the network has no guests', async () => {
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    expect(
      await screen.findByText('No guest devices on this network'),
    ).toBeTruthy();
  });

  it('lists a guest with a Remove action', async () => {
    mockList([buildDevice({is_guest: true, device_name: 'Visitor'})]);

    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    expect(await screen.findByText('Visitor')).toBeTruthy();
    expect(await screen.findByRole('button', {name: 'Remove'})).toBeTruthy();
    // One record serves the NETWORK rows, rename and guest removal.
    expect(networkService.getCurrentNetwork).toHaveBeenCalledTimes(1);
  });

  it('offers a member no Remove on a guest (admin-only in the API)', async () => {
    mockMember();
    mockList([buildDevice({is_guest: true, device_name: 'Visitor'})]);

    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    expect(await screen.findByText('Visitor')).toBeTruthy();
    // The record has loaded: the role row says Member.
    expect(await screen.findByText(NETWORK_STRINGS.ROLE_MEMBER)).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Remove'})).toBeNull();
  });

  it('offers its admin Invite and Manage guests', async () => {
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    expect(await screen.findByText('Invite to this network')).toBeTruthy();
    expect(screen.getByText('Manage guests')).toBeTruthy();
  });

  it('offers a member no Invite or Manage guests (admin-only in the API)', async () => {
    mockMember();

    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    // The record has loaded: the role row says Member.
    expect(await screen.findByText(NETWORK_STRINGS.ROLE_MEMBER)).toBeTruthy();
    expect(screen.queryByText('Invite to this network')).toBeNull();
    expect(screen.queryByText('Manage guests')).toBeNull();
    // Joining another network and the members screen stay a member's too.
    expect(screen.getByText('Network members')).toBeTruthy();
  });

  it('claims this WiFi as a new network only after confirming', async () => {
    registration.claimThisWifi.mockResolvedValue({
      kind: 'joined',
      networkName: 'Cabin',
      isHome: true,
    });
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText('Use this WiFi as my network'));
    expect(registration.claimThisWifi).not.toHaveBeenCalled();
    expect(screen.getByText('Use this WiFi as your network?')).toBeTruthy();
    await waitFor(() =>
      expect(networkService.getCurrentNetwork).toHaveBeenCalledTimes(1),
    );
    networkService.getCurrentNetwork.mockResolvedValueOnce({
      wifi_id: 'wifi-2',
      name: 'Cabin',
      ssid: 'CabinWiFi',
      bssids: ['AA:BB:CC:DD:EE:02'],
      is_admin: true,
      member_count: 0,
      created_at: '2026-01-02T00:00:00Z',
    });
    fireEvent.press(screen.getByText('Use this WiFi'));

    expect(await screen.findByText('This phone is now on Cabin')).toBeTruthy();
    expect(registration.claimThisWifi).toHaveBeenCalledTimes(1);
    // The NETWORK rows now describe the claimed network, not the old one.
    expect(await screen.findByText('CabinWiFi')).toBeTruthy();
    expect(screen.getByText('No invited members')).toBeTruthy();
    expect(networkService.getCurrentNetwork).toHaveBeenCalledTimes(2);
  });

  it('asks for WiFi when claiming without one', async () => {
    registration.claimThisWifi.mockResolvedValue({kind: 'no-wifi'});
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText('Use this WiFi as my network'));
    fireEvent.press(screen.getByText('Use this WiFi'));

    expect(await screen.findByText(/Connect to WiFi/)).toBeTruthy();
  });

  it('shows the server error when claiming fails', async () => {
    registration.claimThisWifi.mockRejectedValue([
      {code: 'SYS_001', message: 'An unexpected error occurred'},
    ]);
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText('Use this WiFi as my network'));
    fireEvent.press(screen.getByText('Use this WiFi'));

    expect(
      (await screen.findAllByText(/An unexpected error occurred/)).length,
    ).toBeGreaterThan(0);
  });

  it('opens the members screen', async () => {
    render(
      <Providers>
        <SettingsScreen />
      </Providers>,
    );

    fireEvent.press(await screen.findByText('Network members'));

    expect(mockNavigate).toHaveBeenCalledWith('Members');
  });
});

describe('ProfileScreen', () => {
  it('shows the account and the change-password form', async () => {
    render(
      <Providers>
        <ProfileScreen />
      </Providers>,
    );

    expect(await screen.findByText('dev@example.com')).toBeTruthy();
    expect(screen.getByText('CHANGE PASSWORD')).toBeTruthy();
  });
});
