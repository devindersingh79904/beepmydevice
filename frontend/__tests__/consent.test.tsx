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
import {useAuth} from '../src/hooks/useAuth';
import {useConsent} from '../src/hooks/useConsent';
import {useSetupNotices} from '../src/hooks/useSetupNotices';
import {DeleteAccountScreen} from '../src/screens/AppStack/DeleteAccountScreen';
import {RootNavigator} from '../src/navigation/RootNavigator';
import {LocationDisclosureScreen} from '../src/screens/Consent/LocationDisclosureScreen';
import {TermsAcceptScreen} from '../src/screens/Consent/TermsAcceptScreen';
import {STORAGE_KEYS} from '../src/utils/constants';

jest.mock('../src/services/auth');
jest.mock('../src/services/device');
jest.mock('../src/services/notification');

jest.mock('@react-navigation/native', () => ({
  NavigationContainer: ({children}: {children: React.ReactNode}) => children,
  useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()}),
}));

// The root's stacks, stubbed: the real terms screen, a sign-in/sign-up stack
// with one button each, and an app stack that can sign out.
jest.mock('../src/navigation/ConsentNavigator', () => {
  const ReactModule = require('react');
  const {Text: RNText} = require('react-native');
  const {TermsAcceptScreen: Terms} = require(
    '../src/screens/Consent/TermsAcceptScreen',
  );
  return {
    ConsentNavigator: ({step}: {step: string}) =>
      step === 'TermsAccept'
        ? ReactModule.createElement(Terms)
        : ReactModule.createElement(RNText, null, `CONSENT ${step}`),
  };
});

jest.mock('../src/navigation/AuthNavigator', () => {
  const ReactModule = require('react');
  const {Text: RNText} = require('react-native');
  const {useAuth: useAuthHook} = require('../src/hooks/useAuth');
  const {useConsent: useConsentHook} = require('../src/hooks/useConsent');
  const credentials = {email: 'dev@example.com', password: 'sup3rsecret'};
  return {
    AuthNavigator: () => {
      const auth = useAuthHook();
      const consentValue = useConsentHook();
      return ReactModule.createElement(
        ReactModule.Fragment,
        null,
        ReactModule.createElement(
          RNText,
          null,
          `AUTH STACK terms=${String(consentValue.hasAcceptedTerms)}`,
        ),
        ReactModule.createElement(
          RNText,
          {onPress: () => auth.login(credentials)},
          'SIGN IN',
        ),
        ReactModule.createElement(
          RNText,
          {
            onPress: () =>
              auth.register({...credentials, terms_version: 'current'}),
          },
          'SIGN UP',
        ),
      );
    },
  };
});

jest.mock('../src/navigation/AppNavigator', () => {
  const ReactModule = require('react');
  const {Text: RNText} = require('react-native');
  const {useAuth: useAuthHook} = require('../src/hooks/useAuth');
  return {
    AppNavigator: () => {
      const auth = useAuthHook();
      return ReactModule.createElement(
        RNText,
        {onPress: () => auth.logout()},
        'APP STACK',
      );
    },
  };
});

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

const STALE_VERSION = '2000-01-01';

/** This install accepted an earlier version as a guest. */
async function acceptedEarlierVersion(): Promise<void> {
  await AsyncStorage.setItem(
    STORAGE_KEYS.TERMS_ACCEPTED_VERSION,
    JSON.stringify(STALE_VERSION),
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
    expect(screen.getByText(LEGAL_STRINGS.ACCEPT_HEADING)).toBeTruthy();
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

  it('keeps the account signed in when no stored user came back from accepting', async () => {
    signIn();
    authService.acceptTerms.mockResolvedValue(null);
    const {result} = renderHook(() => useAuth(), {wrapper: Providers});
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

    await act(async () => {
      await result.current.acceptTerms();
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.user?.user_id).toBe(SIGNED_IN.user_id);
    expect(result.current.user?.terms_version).toBe(TERMS_VERSION);
  });

  it.each([
    ['the updated user', {...SIGNED_IN, terms_version: TERMS_VERSION}],
    ['nothing stored', null],
  ])(
    'leaves an account switched in mid-accept alone (%s came back)',
    async (_label, returned) => {
      signIn();
      let finish: (user: typeof returned) => void = () => undefined;
      authService.acceptTerms.mockReturnValue(
        new Promise(resolve => {
          finish = resolve;
        }),
      );
      const {result} = renderHook(() => useAuth(), {wrapper: Providers});
      await waitFor(() => expect(result.current.isAuthenticated).toBe(true));

      let accepting: Promise<void> = Promise.resolve();
      act(() => {
        accepting = result.current.acceptTerms();
      });
      const other = {...SIGNED_IN, user_id: 'user-2', email: 'b@example.com'};
      authService.login.mockResolvedValue({
        token: 'other-jwt',
      } as Awaited<ReturnType<typeof authService.login>>);
      authService.getStoredUser.mockResolvedValue(other);
      await act(async () => {
        await result.current.login({
          email: other.email,
          password: 'sup3rsecret',
        });
      });
      await act(async () => {
        finish(returned);
        await accepting;
      });

      expect(result.current.user).toEqual(other);
    },
  );

  it('tells a signed-out guest with an old version what changed, and lets it sign in instead', async () => {
    await acceptedEarlierVersion();
    const probe: {consent?: ReturnType<typeof useConsent>} = {};
    function Probe(): null {
      probe.consent = useConsent();
      return null;
    }
    render(
      <Providers>
        <TermsAcceptScreen />
        <Probe />
      </Providers>,
    );

    expect(await screen.findByText(LEGAL_STRINGS.UPDATED_HEADING)).toBeTruthy();
    expect(screen.getByText(LEGAL_STRINGS.UPDATED_INTRO)).toBeTruthy();
    expect(screen.queryByText(LEGAL_STRINGS.SIGN_OUT)).toBeNull();
    expect(probe.consent?.isTermsDeferred).toBe(false);

    await act(async () => {
      fireEvent.press(screen.getByText(LEGAL_STRINGS.SIGN_IN_INSTEAD));
    });

    expect(probe.consent?.isTermsDeferred).toBe(true);
    // Put off, not accepted: nothing is recorded.
    await expect(
      AsyncStorage.getItem(STORAGE_KEYS.TERMS_ACCEPTED_VERSION),
    ).resolves.toBe(JSON.stringify(STALE_VERSION));
  });
});

/** The root with real providers: how often the terms are shown, end to end. */
describe('terms are shown at most once', () => {
  const issued = {
    user_id: 'user-1',
    token: 'jwt',
    token_type: 'bearer',
    expires_at: '',
    refresh_token: 'refresh',
    refresh_expires_at: '',
    terms_version: STALE_VERSION,
  };

  beforeEach(async () => {
    await AsyncStorage.setItem(
      STORAGE_KEYS.LOCATION_DISCLOSURE,
      JSON.stringify('accepted'),
    );
    authService.login.mockResolvedValue(issued);
    authService.register.mockResolvedValue({
      ...issued,
      terms_version: TERMS_VERSION,
    });
    authService.logout.mockResolvedValue(undefined);
  });

  const renderRoot = (): void => {
    render(
      <Providers>
        <RootNavigator />
      </Providers>,
    );
  };

  const signInAs = async (user: typeof SIGNED_IN): Promise<void> => {
    authService.getStoredUser.mockResolvedValue(user);
    await act(async () => {
      fireEvent.press(screen.getByText('SIGN IN'));
    });
  };

  it('stale guest: sign in instead, then a stale account accepts once', async () => {
    await acceptedEarlierVersion();
    authService.acceptTerms.mockResolvedValue({
      ...SIGNED_IN,
      terms_version: TERMS_VERSION,
    });
    renderRoot();

    expect(await screen.findByText(LEGAL_STRINGS.UPDATED_HEADING)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText(LEGAL_STRINGS.SIGN_IN_INSTEAD));
    });
    await signInAs(SIGNED_IN);

    // The one acceptance this person makes.
    fireEvent.press(
      screen.getByRole('checkbox', {name: LEGAL_STRINGS.CONSENT_LABEL}),
    );
    await act(async () => {
      fireEvent.press(
        screen.getByRole('button', {name: LEGAL_STRINGS.ACCEPT_BUTTON}),
      );
    });

    expect(await screen.findByText('APP STACK')).toBeTruthy();
    expect(authService.acceptTerms).toHaveBeenCalledTimes(1);
    // ...and it holds for this install too: signing out asks nothing.
    await act(async () => {
      fireEvent.press(screen.getByText('APP STACK'));
    });
    expect(await screen.findByText('AUTH STACK terms=true')).toBeTruthy();
    expect(screen.queryByText(LEGAL_STRINGS.UPDATED_HEADING)).toBeNull();
  });

  it('stale guest that accepted the update is not asked again by a stale account', async () => {
    await acceptedEarlierVersion();
    authService.acceptTerms.mockResolvedValue({
      ...SIGNED_IN,
      terms_version: TERMS_VERSION,
    });
    renderRoot();

    fireEvent.press(
      await screen.findByRole('checkbox', {name: LEGAL_STRINGS.CONSENT_LABEL}),
    );
    await act(async () => {
      fireEvent.press(
        screen.getByRole('button', {name: LEGAL_STRINGS.ACCEPT_BUTTON}),
      );
    });
    await signInAs(SIGNED_IN);

    expect(await screen.findByText('APP STACK')).toBeTruthy();
    expect(screen.queryByText(LEGAL_STRINGS.UPDATED_HEADING)).toBeNull();
    // Recorded on the server without the screen.
    expect(authService.acceptTerms).toHaveBeenCalledWith(TERMS_VERSION);
  });

  it('sign up, then log out: this install has accepted, so Join asks nothing', async () => {
    authService.getStoredUser.mockResolvedValue({
      ...SIGNED_IN,
      terms_version: TERMS_VERSION,
    });
    renderRoot();

    expect(await screen.findByText('AUTH STACK terms=false')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('SIGN UP'));
    });
    expect(await screen.findByText('APP STACK')).toBeTruthy();
    await waitFor(async () =>
      expect(
        await AsyncStorage.getItem(STORAGE_KEYS.TERMS_ACCEPTED_VERSION),
      ).toBe(JSON.stringify(TERMS_VERSION)),
    );

    await act(async () => {
      fireEvent.press(screen.getByText('APP STACK'));
    });
    expect(await screen.findByText('AUTH STACK terms=true')).toBeTruthy();
    expect(authService.acceptTerms).not.toHaveBeenCalled();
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
      isNetworkAdmin: null,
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
