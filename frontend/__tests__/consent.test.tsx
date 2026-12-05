/** Release gates: terms, the location disclosure, setup notices, deletion. */

import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import {Text} from 'react-native';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';

import {ErrorBoundary} from '../src/components/ErrorBoundary';
import {PermissionNotices} from '../src/components/PermissionNotice';
import {fillLegalTokens, TERMS_VERSION} from '../src/constants/legal';
import {
  ACCOUNT_STRINGS,
  DISCLOSURE_STRINGS,
  ERROR_BOUNDARY_STRINGS,
  LEGAL_STRINGS,
  SETUP_STRINGS,
} from '../src/constants/strings';
import {AuthProvider} from '../src/context/AuthContext';
import {ConsentProvider} from '../src/context/ConsentContext';
import {ErrorProvider} from '../src/context/ErrorContext';
import {
  RegistrationContext,
  type RegistrationContextValue,
} from '../src/context/RegistrationContext';
import {useConsent} from '../src/hooks/useConsent';
import {useSetupNotices} from '../src/hooks/useSetupNotices';
import {DeleteAccountScreen} from '../src/screens/AppStack/DeleteAccountScreen';
import {LocationDisclosureScreen} from '../src/screens/Consent/LocationDisclosureScreen';
import {TermsAcceptScreen} from '../src/screens/Consent/TermsAcceptScreen';
import {STORAGE_KEYS} from '../src/utils/constants';

jest.mock('../src/services/auth');
jest.mock('../src/services/device');
jest.mock('../src/services/notification');

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
}));

const authService = require('../src/services/auth') as jest.Mocked<
  typeof import('../src/services/auth')
>;
const deviceService = require('../src/services/device') as jest.Mocked<
  typeof import('../src/services/device')
>;

const SIGNED_IN = {
  user_id: 'user-1',
  email: 'dev@example.com',
  created_at: '',
  terms_version: '2000-01-01',
};

function Providers({children}: {children: React.ReactNode}): React.JSX.Element {
  return (
    <ErrorProvider>
      <ConsentProvider>
        <AuthProvider>{children}</AuthProvider>
      </ConsentProvider>
    </ErrorProvider>
  );
}

function signIn(): void {
  authService.getStoredToken.mockResolvedValue('stored-jwt');
  authService.getStoredUser.mockResolvedValue(SIGNED_IN);
}

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  authService.getStoredToken.mockResolvedValue(null);
  authService.getStoredUser.mockResolvedValue(null);
  deviceService.requestLocationPermission.mockResolvedValue('granted');
});

describe('TermsAcceptScreen', () => {
  const checkbox = (): ReturnType<typeof screen.getByRole> =>
    screen.getByRole('checkbox', {name: LEGAL_STRINGS.CONSENT_LABEL});

  it('starts unticked and accepts for this install only once ticked', async () => {
    render(
      <Providers>
        <TermsAcceptScreen />
      </Providers>,
    );
    const accept = await screen.findByRole('button', {
      name: LEGAL_STRINGS.ACCEPT_BUTTON,
    });
    expect(accept).toBeDisabled();
    expect(screen.queryByText(LEGAL_STRINGS.SIGN_OUT)).toBeNull();

    fireEvent.press(checkbox());
    await act(async () => {
      fireEvent.press(accept);
    });

    await expect(
      AsyncStorage.getItem(STORAGE_KEYS.TERMS_ACCEPTED_VERSION),
    ).resolves.toBe(JSON.stringify(TERMS_VERSION));
    expect(authService.acceptTerms).not.toHaveBeenCalled();
  });

  it('asks an account to accept a new version on the server', async () => {
    signIn();
    authService.acceptTerms.mockResolvedValue({
      ...SIGNED_IN,
      terms_version: TERMS_VERSION,
    });
    render(
      <Providers>
        <TermsAcceptScreen />
      </Providers>,
    );

    expect(await screen.findByText(LEGAL_STRINGS.UPDATED_HEADING)).toBeTruthy();
    expect(screen.getByText(LEGAL_STRINGS.SIGN_OUT)).toBeTruthy();
    fireEvent.press(checkbox());
    await act(async () => {
      fireEvent.press(
        screen.getByRole('button', {name: LEGAL_STRINGS.ACCEPT_BUTTON}),
      );
    });

    expect(authService.acceptTerms).toHaveBeenCalledWith(TERMS_VERSION);
  });
});

describe('LocationDisclosureScreen', () => {
  function renderWithAnswer(): {current: ReturnType<typeof useConsent>} {
    const answer = {} as {current: ReturnType<typeof useConsent>};
    function Probe(): null {
      answer.current = useConsent();
      return null;
    }
    render(
      <Providers>
        <LocationDisclosureScreen />
        <Probe />
      </Providers>,
    );
    return answer;
  }

  it('asks for location only after Continue', async () => {
    const consent = renderWithAnswer();
    await waitFor(() => expect(consent.current.isReady).toBe(true));
    expect(deviceService.requestLocationPermission).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByText(DISCLOSURE_STRINGS.CONTINUE));
    });

    expect(deviceService.requestLocationPermission).toHaveBeenCalled();
    expect(consent.current.locationDisclosure).toBe('accepted');
  });

  it('records a refusal without asking', async () => {
    const consent = renderWithAnswer();
    await waitFor(() => expect(consent.current.isReady).toBe(true));

    await act(async () => {
      fireEvent.press(screen.getByText(DISCLOSURE_STRINGS.NOT_NOW));
    });

    expect(deviceService.requestLocationPermission).not.toHaveBeenCalled();
    expect(consent.current.locationDisclosure).toBe('declined');
    await expect(
      AsyncStorage.getItem(STORAGE_KEYS.LOCATION_DISCLOSURE),
    ).resolves.toBe(JSON.stringify('declined'));
  });
});

describe('useSetupNotices', () => {
  function noticesFor(
    overrides: Partial<RegistrationContextValue>,
  ): ReturnType<typeof useSetupNotices> {
    const value: RegistrationContextValue = {
      deviceId: 'device-1',
      needsInvite: false,
      locationIssue: null,
      fixLocation: jest.fn(async () => undefined),
      joinWithCode: jest.fn(),
      claimThisWifi: jest.fn(),
      reregister: jest.fn(),
      notificationStatus: 'granted',
      fixNotifications: jest.fn(async () => undefined),
      deliveryChecks: null,
      fixPausing: jest.fn(async () => undefined),
      allowDnd: jest.fn(async () => undefined),
      ...overrides,
    };
    const {result} = renderHook(() => useSetupNotices(), {
      wrapper: ({children}) => (
        <RegistrationContext.Provider value={value}>
          {children}
        </RegistrationContext.Provider>
      ),
    });
    return result.current;
  }

  it('is empty when the phone can be found and beeped', () => {
    expect(noticesFor({})).toEqual([]);
  });

  it('explains blocked notifications and offers the settings', () => {
    const fixNotifications = jest.fn(async () => undefined);
    const notices = noticesFor({
      notificationStatus: 'blocked',
      fixNotifications,
    });

    render(<PermissionNotices notices={notices} />);
    expect(
      screen.getByText(SETUP_STRINGS.NOTIFICATIONS_BLOCKED_MESSAGE),
    ).toBeTruthy();
    fireEvent.press(screen.getByText(SETUP_STRINGS.OPEN_SETTINGS));
    expect(fixNotifications).toHaveBeenCalled();
  });

  it('explains app pausing and opens its setting (REL-014)', () => {
    const fixPausing = jest.fn(async () => undefined);
    const notices = noticesFor({
      deliveryChecks: {mayBePausedWhenUnused: true, hasDndAccess: false},
      fixPausing,
    });

    render(<PermissionNotices notices={notices} />);
    expect(screen.getByText(SETUP_STRINGS.HIBERNATION_MESSAGE)).toBeTruthy();
    fireEvent.press(screen.getByText(SETUP_STRINGS.OPEN_SETTINGS));
    expect(fixPausing).toHaveBeenCalled();
  });

  it('says nothing about pausing once the app is exempt', () => {
    expect(
      noticesFor({
        deliveryChecks: {mayBePausedWhenUnused: false, hasDndAccess: false},
      }),
    ).toEqual([]);
  });

  it('asks for precise location when only approximate is allowed', () => {
    const notices = noticesFor({locationIssue: 'approximate'});

    expect(notices.map(notice => notice.title)).toEqual([
      SETUP_STRINGS.APPROXIMATE_TITLE,
    ]);
  });
});

describe('DeleteAccountScreen', () => {
  it('re-asks for the password and confirms before deleting', async () => {
    signIn();
    authService.deleteAccount.mockResolvedValue(undefined);
    render(
      <Providers>
        <DeleteAccountScreen />
      </Providers>,
    );
    const button = screen.getByRole('button', {
      name: ACCOUNT_STRINGS.DELETE_BUTTON,
    });
    expect(button).toBeDisabled();

    fireEvent.changeText(screen.getByTestId('delete-password'), 'pw');
    fireEvent.press(button);
    expect(authService.deleteAccount).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(screen.getByText(ACCOUNT_STRINGS.CONFIRM_LABEL));
    });

    expect(authService.deleteAccount).toHaveBeenCalledWith('pw');
  });

  it('shows a wrong password on the field and deletes nothing', async () => {
    signIn();
    authService.deleteAccount.mockRejectedValue([
      {code: 'AUTH_001', message: 'Password is incorrect', field: 'password'},
    ]);
    render(
      <Providers>
        <DeleteAccountScreen />
      </Providers>,
    );

    fireEvent.changeText(screen.getByTestId('delete-password'), 'wrong');
    fireEvent.press(
      screen.getByRole('button', {name: ACCOUNT_STRINGS.DELETE_BUTTON}),
    );
    await act(async () => {
      fireEvent.press(screen.getByText(ACCOUNT_STRINGS.CONFIRM_LABEL));
    });

    expect(await screen.findByText('Password is incorrect')).toBeTruthy();
  });
});

describe('ErrorBoundary', () => {
  function Boom({explode}: {explode: boolean}): React.JSX.Element {
    if (explode) {
      throw new Error('render failed');
    }
    return <Text>All good</Text>;
  }

  it('shows a fallback instead of a white screen, and restarts', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let explode = true;
    function Toggle(): React.JSX.Element {
      return <Boom explode={explode} />;
    }
    render(
      <ErrorBoundary>
        <Toggle />
      </ErrorBoundary>,
    );
    expect(screen.getByText(ERROR_BOUNDARY_STRINGS.TITLE)).toBeTruthy();

    explode = false;
    fireEvent.press(screen.getByText(ERROR_BOUNDARY_STRINGS.RESTART));
    expect(screen.getByText('All good')).toBeTruthy();
  });
});

describe('legal text', () => {
  it('fills known tokens and leaves unknown ones visible', () => {
    expect(fillLegalTokens('under {{minimum_age}}')).toBe('under 13');
    expect(fillLegalTokens('{{nope}}')).toBe('{{nope}}');
  });
});
