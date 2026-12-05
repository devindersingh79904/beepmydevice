import React from 'react';
import {Share} from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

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

jest.mock('../src/hooks/useAuth', () => ({
  useAuth: () => ({isAuthenticated: false}),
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

function renderJoin(
  joinWithCode: RegistrationContextValue['joinWithCode'],
): void {
  render(
    <ErrorProvider>
      <RegistrationContext.Provider
        value={{
          needsInvite: true,
          needsLocationPermission: false,
          joinWithCode,
          claimThisWifi: jest.fn(),
          reregister: jest.fn(),
        }}>
        <JoinNetworkScreen />
      </RegistrationContext.Provider>
    </ErrorProvider>,
  );
}

describe('JoinNetworkScreen', () => {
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

    expect(joinWithCode).toHaveBeenCalledWith('abcde-fghjk');
    expect(screen.getByText("You're on Friends-WiFi")).toBeTruthy();
    expect(screen.getByText(/cannot send alerts/)).toBeTruthy();
    expect(screen.getByText(/shows as away/)).toBeTruthy();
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

    expect(screen.getByText(/This invite code is not valid./)).toBeTruthy();
  });

  it('explains a missing WiFi network', async () => {
    renderJoin(jest.fn().mockResolvedValue({kind: 'no-wifi'}));

    fireEvent.changeText(screen.getByTestId('invite-code'), 'ABCDE-FGHJK');
    await act(async () => {
      fireEvent.press(screen.getByText('Join network'));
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
          needsLocationPermission: false,
          joinWithCode: jest.fn(),
          claimThisWifi: jest.fn(),
          reregister,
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
