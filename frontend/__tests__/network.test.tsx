import React from 'react';
import {Share} from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import {
  ConsentContext,
  type ConsentContextValue,
} from '../src/context/ConsentContext';
import {ErrorProvider} from '../src/context/ErrorContext';
import {
  RegistrationContext,
  type RegistrationContextValue,
} from '../src/context/RegistrationContext';
import {InviteScreen} from '../src/screens/AppStack/InviteScreen';
import {MembersScreen} from '../src/screens/AppStack/MembersScreen';
import {JoinNetworkScreen} from '../src/screens/AuthStack/JoinNetworkScreen';
import {normalizeInviteCode} from '../src/hooks/useJoinNetwork';
import {API_ROUTES} from '../src/utils/constants';

jest.mock('../src/services/api', () => {
  const actual = jest.requireActual('../src/services/api');
  return {
    ...actual,
    get: jest.fn(),
    post: jest.fn(),
    remove: jest.fn(),
  };
});

let mockIsAuthenticated = false;
jest.mock('../src/hooks/useAuth', () => ({
  useAuth: () => ({isAuthenticated: mockIsAuthenticated}),
}));

const mockRefreshDevices = jest.fn();
jest.mock('../src/hooks/useDevices', () => ({
  useDevices: () => ({refresh: mockRefreshDevices}),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: jest.fn(),
    popTo: jest.fn(),
    goBack: jest.fn(),
  }),
}));

const api = require('../src/services/api') as {
  get: jest.Mock;
  post: jest.Mock;
  remove: jest.Mock;
};
const networkService =
  require('../src/services/network') as typeof import('../src/services/network');

const CREATED = {
  invite_id: 'invite-1',
  code: 'ABCDE-FGHJK',
  network_name: 'Home-WiFi',
  expires_at: '2026-12-05T12:30:00Z',
  created_at: '2026-12-05T12:00:00Z',
};

const MEMBER = {
  user_id: 'user-2',
  email: 'kid@example.com',
  joined_at: '2026-12-05T12:00:00Z',
  device_count: 2,
};

const JOINED = {
  wifi_id: 'wifi-9',
  network_name: 'Grandma-WiFi',
  joined_at: '2026-12-01T12:00:00Z',
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('network service', () => {
  it('creates, lists and revokes invites through API_ROUTES', async () => {
    api.post.mockResolvedValueOnce(CREATED);
    api.get.mockResolvedValueOnce([]);

    await expect(networkService.createInvite()).resolves.toEqual(CREATED);
    await expect(networkService.listInvites()).resolves.toEqual([]);
    await networkService.revokeInvite('invite-1');

    expect(api.post).toHaveBeenCalledWith(API_ROUTES.NETWORK_INVITES, {});
    expect(api.get).toHaveBeenCalledWith(API_ROUTES.NETWORK_INVITES);
    expect(api.remove).toHaveBeenCalledWith(
      API_ROUTES.NETWORK_INVITE_DETAIL('invite-1'),
    );
  });

  it('lists, removes and leaves memberships through API_ROUTES', async () => {
    api.get.mockResolvedValueOnce([MEMBER]).mockResolvedValueOnce([JOINED]);

    await expect(networkService.listMembers()).resolves.toEqual([MEMBER]);
    await expect(networkService.listMemberships()).resolves.toEqual([JOINED]);
    await networkService.removeMember('user-2');
    await networkService.leaveNetwork('wifi-9');

    expect(api.get).toHaveBeenNthCalledWith(1, API_ROUTES.NETWORK_MEMBERS);
    expect(api.get).toHaveBeenNthCalledWith(2, API_ROUTES.NETWORK_MEMBERSHIPS);
    expect(api.remove).toHaveBeenNthCalledWith(
      1,
      API_ROUTES.NETWORK_MEMBER_DETAIL('user-2'),
    );
    expect(api.remove).toHaveBeenNthCalledWith(
      2,
      API_ROUTES.NETWORK_MEMBERSHIP_DETAIL('wifi-9'),
    );
  });
});

describe('normalizeInviteCode', () => {
  it('keeps letters and digits only, uppercased', () => {
    expect(normalizeInviteCode(' abcde-fghjk ')).toBe('ABCDEFGHJK');
  });
});

let consent: ConsentContextValue;

beforeEach(() => {
  mockIsAuthenticated = false;
  consent = {
    isReady: true,
    hasAcceptedTerms: true,
    hasStaleTerms: false,
    acceptTerms: jest.fn(),
    isTermsDeferred: false,
    deferTerms: jest.fn(),
    locationDisclosure: 'accepted',
    acceptLocationDisclosure: jest.fn(async () => 'granted' as const),
    declineLocationDisclosure: jest.fn(),
  };
});

function renderJoin(
  joinWithCode: RegistrationContextValue['joinWithCode'],
): void {
  render(
    <ErrorProvider>
      <RegistrationContext.Provider
        value={{
          needsInvite: true,
          locationIssue: null,
          fixLocation: jest.fn(),
          deviceId: null,
          notificationStatus: 'granted' as const,
          fixNotifications: jest.fn(),
          deliveryChecks: null,
          fixPausing: jest.fn(async () => undefined),
          allowDnd: jest.fn(async () => undefined),
          joinWithCode,
          claimThisWifi: jest.fn(),
          reregister: jest.fn(),
          isNetworkAdmin: null,
        }}>
        <ConsentContext.Provider value={consent}>
          <JoinNetworkScreen />
        </ConsentContext.Provider>
      </RegistrationContext.Provider>
    </ErrorProvider>,
  );
}

describe('JoinNetworkScreen', () => {
  it('shows the location disclosure before the form, and asks only on Continue', async () => {
    consent.locationDisclosure = 'unanswered';
    renderJoin(jest.fn());

    expect(screen.queryByTestId('invite-code')).toBeNull();
    expect(consent.acceptLocationDisclosure).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByText('Continue'));
    });
    expect(consent.acceptLocationDisclosure).toHaveBeenCalled();
  });

  it('rejects a code of the wrong length without calling the API', async () => {
    const joinWithCode = jest.fn();
    renderJoin(joinWithCode);

    fireEvent.changeText(screen.getByTestId('invite-code'), 'ABC');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });

    expect(joinWithCode).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter the 10-character code/)).toBeTruthy();
  });

  it('has a guest accept the terms here, once, before the code is sent', async () => {
    consent.hasAcceptedTerms = false;
    const order: string[] = [];
    consent.acceptTerms = jest.fn(async () => {
      order.push('accept');
    });
    const joinWithCode = jest.fn(async () => {
      order.push('join');
      return {kind: 'joined' as const, networkName: 'Home', isHome: true};
    });
    renderJoin(joinWithCode);

    fireEvent.changeText(screen.getByTestId('invite-code'), 'ABCDE-FGHJK');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });
    // Not ticked: the button is inert and nothing is redeemed.
    expect(screen.queryByText('Yes, join')).toBeNull();

    fireEvent.press(screen.getByLabelText(/accept the Terms of Service/));
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Yes, join'));
    });

    expect(order).toEqual(['accept', 'join']);
  });

  it('shows no terms checkbox to a guest that has already accepted them', () => {
    renderJoin(jest.fn());

    expect(screen.queryByLabelText(/accept the Terms of Service/)).toBeNull();
    // The same "already accepted" line Sign up shows, not silence.
    expect(screen.getByTestId('terms-already-accepted')).toBeTruthy();
    expect(screen.getByText('Join network')).not.toBeDisabled();
  });

  it('shows no terms at all to a signed-in account', () => {
    mockIsAuthenticated = true;
    renderJoin(jest.fn());

    expect(screen.queryByTestId('terms-already-accepted')).toBeNull();
    expect(screen.queryByLabelText(/accept the Terms of Service/)).toBeNull();
  });

  it('shows the generic banner when joining fails unexpectedly (PLAY-022)', async () => {
    const joinWithCode = jest.fn(async () => {
      throw new TypeError('boom');
    });
    renderJoin(joinWithCode);

    fireEvent.changeText(screen.getByTestId('invite-code'), 'ABCDE-FGHJK');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Yes, join'));
    });

    expect(
      await screen.findByText('Something went wrong. Please try again.'),
    ).toBeTruthy();
  });

  it('shows where the phone now rings after joining', async () => {
    const joinWithCode = jest.fn().mockResolvedValue({
      kind: 'joined',
      networkName: 'Friends-WiFi',
      isHome: false,
    });
    renderJoin(joinWithCode);

    fireEvent.changeText(screen.getByTestId('invite-code'), 'abcde-fghjk');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Yes, join'));
    });

    expect(joinWithCode).toHaveBeenCalledWith('abcde-fghjk');
    expect(screen.getByText("You're on Friends-WiFi")).toBeTruthy();
    expect(screen.getByText(/cannot send alerts/)).toBeTruthy();
    expect(screen.getByText(/appears in the device list once/)).toBeTruthy();
  });

  it('warns that the phone moves before redeeming, and cancelling redeems nothing', async () => {
    const joinWithCode = jest.fn();
    renderJoin(joinWithCode);

    fireEvent.changeText(screen.getByTestId('invite-code'), 'ABCDE-FGHJK');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });

    expect(screen.getByText('Move this phone to this network?')).toBeTruthy();
    expect(screen.getByText(/leaves any network it is on now/)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('Cancel'));
    });
    expect(joinWithCode).not.toHaveBeenCalled();
  });

  it('warns a signed-in user that all their phones move', async () => {
    mockIsAuthenticated = true;
    const joinWithCode = jest
      .fn()
      .mockResolvedValue({kind: 'joined', networkName: 'Home', isHome: true});
    renderJoin(joinWithCode);

    fireEvent.changeText(screen.getByTestId('invite-code'), 'ABCDE-FGHJK');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });
    expect(screen.getByText('Move your phones to this network?')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('Yes, join'));
    });

    expect(joinWithCode).toHaveBeenCalledWith('ABCDE-FGHJK');
    expect(screen.getByText(/anyone in the network beeps it/)).toBeTruthy();
  });

  it('puts an invalid-code error on the field', async () => {
    const joinWithCode = jest.fn().mockRejectedValue([
      {
        code: 'INVITE_001',
        message: 'This invite code is not valid.',
        field: 'invite_code',
      },
    ]);
    renderJoin(joinWithCode);

    fireEvent.changeText(screen.getByTestId('invite-code'), 'ABCDE-FGHJK');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Yes, join'));
    });

    expect(screen.getByText(/This invite code is not valid./)).toBeTruthy();
  });

  it('explains a missing WiFi network', async () => {
    renderJoin(jest.fn().mockResolvedValue({kind: 'no-wifi'}));

    fireEvent.changeText(screen.getByTestId('invite-code'), 'ABCDE-FGHJK');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Yes, join'));
    });

    expect(screen.getByTestId('join-no-wifi')).toBeTruthy();
  });
});

describe('InviteScreen', () => {
  it('creates a code, shows it, shares it and revokes it', async () => {
    api.get.mockResolvedValue([]);
    api.post.mockResolvedValue(CREATED);
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({action: 'sharedAction', activityType: undefined});
    render(
      <ErrorProvider>
        <InviteScreen />
      </ErrorProvider>,
    );
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.getByText('No open invites')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText('Create invite code'));
    });
    expect(screen.getByText('ABCDE-FGHJK')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText('Share code'));
    });
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('ABCDE-FGHJK'),
      }),
    );

    await act(async () => {
      fireEvent.press(screen.getByText('Revoke'));
    });
    expect(api.remove).toHaveBeenCalledWith(
      API_ROUTES.NETWORK_INVITE_DETAIL('invite-1'),
    );
    expect(screen.queryByText('ABCDE-FGHJK')).toBeNull();
    expect(screen.getByText('No open invites')).toBeTruthy();
  });

  it('shows the server error when the admin has no network', async () => {
    api.get.mockResolvedValue([]);
    api.post.mockRejectedValue([
      {code: 'INVITE_003', message: 'You do not administer a WiFi network yet'},
    ]);
    render(
      <ErrorProvider>
        <InviteScreen />
      </ErrorProvider>,
    );
    await waitFor(() => expect(api.get).toHaveBeenCalled());

    await act(async () => {
      fireEvent.press(screen.getByText('Create invite code'));
    });

    expect(
      screen.getAllByText(/do not administer a WiFi network/).length,
    ).toBeGreaterThan(0);
  });
});

function renderMembers(reregister: jest.Mock = jest.fn()): void {
  render(
    <ErrorProvider>
      <RegistrationContext.Provider
        value={{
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
          reregister,
          isNetworkAdmin: null,
        }}>
        <MembersScreen />
      </RegistrationContext.Provider>
    </ErrorProvider>,
  );
}

/** Route-aware GET stub: members on one path, memberships on the other. */
function mockMembership(members: unknown[], memberships: unknown[]): void {
  api.get.mockImplementation((path: string) =>
    Promise.resolve(
      path === API_ROUTES.NETWORK_MEMBERS ? members : memberships,
    ),
  );
}

describe('MembersScreen', () => {
  it('says so when there are no members and no joined networks', async () => {
    mockMembership([], []);
    renderMembers();

    expect(await screen.findByText('No members yet')).toBeTruthy();
    expect(
      screen.getByText("You haven't joined anyone else's network"),
    ).toBeTruthy();
  });

  it('removes a member only after confirming', async () => {
    mockMembership([MEMBER], []);
    api.remove.mockResolvedValue(undefined);
    renderMembers();
    expect(await screen.findByText('kid@example.com')).toBeTruthy();
    expect(screen.getByText('2 devices')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText('Remove'));
    });
    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.getByText('Remove kid@example.com?')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getAllByText('Remove').at(-1)!);
    });

    expect(api.remove).toHaveBeenCalledWith(
      API_ROUTES.NETWORK_MEMBER_DETAIL('user-2'),
    );
    expect(mockRefreshDevices).toHaveBeenCalled();
    expect(screen.queryByText('kid@example.com')).toBeNull();
    expect(screen.getByText('Member removed')).toBeTruthy();
  });

  it('leaves a network and registers this phone afresh', async () => {
    mockMembership([], [JOINED]);
    api.remove.mockResolvedValue(undefined);
    const reregister = jest.fn().mockResolvedValue(undefined);
    renderMembers(reregister);
    expect(await screen.findByText('Grandma-WiFi')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText('Leave'));
    });
    expect(screen.getByText('Leave Grandma-WiFi?')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getAllByText('Leave').at(-1)!);
    });

    expect(api.remove).toHaveBeenCalledWith(
      API_ROUTES.NETWORK_MEMBERSHIP_DETAIL('wifi-9'),
    );
    expect(reregister).toHaveBeenCalled();
    expect(screen.getByText('You left the network')).toBeTruthy();
  });

  it('keeps the member and shows the error when removal fails', async () => {
    mockMembership([MEMBER], []);
    api.remove.mockRejectedValue([
      {code: 'NETWORK_001', message: 'Not a member of this network'},
    ]);
    renderMembers();
    await screen.findByText('kid@example.com');

    await act(async () => {
      fireEvent.press(screen.getByText('Remove'));
    });
    await act(async () => {
      fireEvent.press(screen.getAllByText('Remove').at(-1)!);
    });

    expect(screen.getByText('kid@example.com')).toBeTruthy();
    expect(
      screen.getAllByText(/Not a member of this network/).length,
    ).toBeGreaterThan(0);
    expect(mockRefreshDevices).not.toHaveBeenCalled();
  });

  it('cancels without calling the API', async () => {
    mockMembership([MEMBER], []);
    renderMembers();
    await screen.findByText('kid@example.com');

    await act(async () => {
      fireEvent.press(screen.getByText('Remove'));
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Cancel'));
    });

    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.queryByText('Remove kid@example.com?')).toBeNull();
  });
});
