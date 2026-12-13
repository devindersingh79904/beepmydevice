/** Members: listing, removing and leaving, each behind a confirmation. */

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {MEMBER_STRINGS as T} from '@/constants/strings';
import {MembersSection} from '@/pages/MembersSection';
import * as networkService from '@/services/network.service';
import {API_ROUTES} from '@/utils/constants';

vi.mock('@/utils/api-client', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/utils/api-client');
  return {...actual, get: vi.fn(), del: vi.fn()};
});

const refresh = vi.fn();
const devices = vi.hoisted(() => ({revision: 0}));
vi.mock('@/contexts/DeviceContext', () => ({
  useDevices: () => ({refresh, revision: devices.revision}),
}));

const client = await import('@/utils/api-client');
const get = vi.mocked(client.get);
const del = vi.mocked(client.del);

const MEMBER = {
  user_id: 'user-2',
  email: 'kid@example.com',
  joined_at: '2026-12-05T12:00:00Z',
  device_count: 2,
};
const JOINED = {wifi_id: 'wifi-9', network_name: 'Grandma-WiFi', joined_at: '2026-12-01T12:00:00Z'};

function serve(members: unknown[], memberships: unknown[]): void {
  get.mockImplementation(async (url: string) =>
    url === API_ROUTES.NETWORK_MEMBERS ? members : memberships,
  );
}

async function confirmIn(dialogName: RegExp, button: string): Promise<void> {
  const dialog = screen.getByRole('dialog', {name: dialogName});
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', {name: button}));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  devices.revision = 0;
  serve([], []);
});

describe('network service: members', () => {
  it('uses API_ROUTES for every member call', async () => {
    del.mockResolvedValue({});
    await networkService.listMembers();
    await networkService.listMemberships();
    await networkService.removeMember('user-2');
    await networkService.leaveNetwork('wifi-9');

    expect(get).toHaveBeenCalledWith(API_ROUTES.NETWORK_MEMBERS);
    expect(get).toHaveBeenCalledWith(API_ROUTES.NETWORK_MEMBERSHIPS);
    expect(del).toHaveBeenCalledWith(API_ROUTES.NETWORK_MEMBER_DETAIL('user-2'));
    expect(del).toHaveBeenCalledWith(API_ROUTES.NETWORK_MEMBERSHIP_DETAIL('wifi-9'));
  });
});

describe('MembersSection', () => {
  it('says so when there is nobody to list', async () => {
    render(<MembersSection />);

    expect(await screen.findByText(T.NO_MEMBERS)).toBeInTheDocument();
    expect(screen.getByText(T.NO_JOINED)).toBeInTheDocument();
  });

  it('removes a member after confirming, and refreshes the device list', async () => {
    serve([MEMBER], []);
    del.mockResolvedValue({devices_removed: 2});
    render(<MembersSection />);
    expect(await screen.findByText('kid@example.com')).toBeInTheDocument();
    expect(screen.getByText(T.deviceCount(2))).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: T.REMOVE_BUTTON}));
    expect(del).not.toHaveBeenCalled();
    await confirmIn(/Remove kid@example.com/, T.REMOVE_BUTTON);

    expect(del).toHaveBeenCalledWith(API_ROUTES.NETWORK_MEMBER_DETAIL('user-2'));
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByText('kid@example.com')).not.toBeInTheDocument();
  });

  it('leaves a joined network after confirming', async () => {
    serve([], [JOINED]);
    del.mockResolvedValue({devices_removed: 1});
    render(<MembersSection />);
    expect(await screen.findByText('Grandma-WiFi')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', {name: T.LEAVE_BUTTON}));
    await confirmIn(/Leave Grandma-WiFi/, T.LEAVE_BUTTON);

    expect(del).toHaveBeenCalledWith(API_ROUTES.NETWORK_MEMBERSHIP_DETAIL('wifi-9'));
    expect(screen.queryByText('Grandma-WiFi')).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('keeps the member and shows the error when removal fails', async () => {
    serve([MEMBER], []);
    del.mockRejectedValue([{code: 'NETWORK_001', message: 'Not a member of this network'}]);
    render(<MembersSection />);
    await screen.findByText('kid@example.com');

    fireEvent.click(screen.getByRole('button', {name: T.REMOVE_BUTTON}));
    await confirmIn(/Remove kid@example.com/, T.REMOVE_BUTTON);

    await waitFor(() =>
      expect(screen.getByText(/Not a member of this network/)).toBeInTheDocument(),
    );
    expect(screen.getByText('kid@example.com')).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('cancels without calling the API', async () => {
    serve([MEMBER], []);
    render(<MembersSection />);
    await screen.findByText('kid@example.com');

    fireEvent.click(screen.getByRole('button', {name: T.REMOVE_BUTTON}));
    fireEvent.click(screen.getByRole('button', {name: T.CANCEL}));

    expect(del).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('reloads both lists when the device context reports a structural change (BE-027)', async () => {
    serve([], [JOINED]);
    const {rerender} = render(<MembersSection />);
    expect(await screen.findByText('Grandma-WiFi')).toBeInTheDocument();

    // Grandma's admin removed this account: the frame bumps the revision.
    serve([], []);
    devices.revision += 1;
    rerender(<MembersSection />);

    await waitFor(() => expect(screen.queryByText('Grandma-WiFi')).not.toBeInTheDocument());
    expect(screen.getByText(T.NO_JOINED)).toBeInTheDocument();
  });
});
