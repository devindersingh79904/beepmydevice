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
import {ConsentProvider} from '../src/context/ConsentContext';
import {DeviceProvider} from '../src/context/DeviceContext';
import {ErrorProvider} from '../src/context/ErrorContext';
import {RegistrationContext} from '../src/context/RegistrationContext';
import {DashboardScreen} from '../src/screens/AppStack/DashboardScreen';
import {DeviceDetailScreen} from '../src/screens/AppStack/DeviceDetailScreen';
import {LegalDocumentScreen} from '../src/screens/AppStack/LegalDocumentScreen';
import {ProfileScreen} from '../src/screens/AppStack/ProfileScreen';
import {SettingsScreen} from '../src/screens/AppStack/SettingsScreen';
import {RegisterScreen} from '../src/screens/AuthStack/RegisterScreen';
import {SplashScreen} from '../src/screens/AuthStack/SplashScreen';
import type {Device} from '../src/types/device';
import {STORAGE_KEYS} from '../src/utils/constants';

jest.mock('../src/services/auth');
jest.mock('../src/services/device');
jest.mock('../src/services/alert');
jest.mock('../src/services/websocket');
jest.mock('../src/services/notification');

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
const websocketService = require('../src/services/websocket') as jest.Mocked<
  typeof import('../src/services/websocket')
>;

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
  websocketService.onStatusUpdate.mockReturnValue(jest.fn());
  websocketService.onConnectionChange.mockReturnValue(jest.fn());
});

describe('SplashScreen', () => {
  it('shows the wordmark and tagline', () => {
    render(<SplashScreen />);

    expect(screen.getByText('BeepMyDevice')).toBeTruthy();
    expect(screen.getByText('Find any device on your WiFi')).toBeTruthy();
  });
});

describe('RegisterScreen', () => {
  it('renders the form', () => {
    render(
      <Providers>
        <RegisterScreen />
      </Providers>,
    );

    // "Create account" is both heading and button; the subtitle is unique.
    expect(screen.getByText('One account, all your devices')).toBeTruthy();
    expect(screen.getByTestId('register-email')).toBeTruthy();
  });

  it('disables submit until the form is valid', () => {
    render(
      <Providers>
        <RegisterScreen />
      </Providers>,
    );

    expect(screen.getByRole('button', {name: 'Create account'})).toBeDisabled();
  });

  it('keeps submit disabled until the policy is agreed to', () => {
    render(
      <Providers>
        <RegisterScreen />
      </Providers>,
    );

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
    render(
      <Providers>
        <LegalDocumentScreen />
      </Providers>,
    );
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
    expect(screen.getByRole('button', {name: 'Remove'})).toBeTruthy();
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
    fireEvent.press(screen.getByText('Use this WiFi'));

    expect(await screen.findByText('This phone is now on Cabin')).toBeTruthy();
    expect(registration.claimThisWifi).toHaveBeenCalledTimes(1);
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
