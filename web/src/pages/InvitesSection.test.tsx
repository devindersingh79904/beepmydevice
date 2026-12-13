/** Invites: issuing, showing, revoking and redeeming codes. */

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {InvitesSection} from '@/pages/InvitesSection';
import {normalizeInviteCode} from '@/services/network.service';
import {API_ROUTES} from '@/utils/constants';

vi.mock('@/utils/api-client', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/utils/api-client');
  return {...actual, get: vi.fn(), post: vi.fn(), del: vi.fn()};
});

const client = await import('@/utils/api-client');
const get = vi.mocked(client.get);
const post = vi.mocked(client.post);
const del = vi.mocked(client.del);

const CREATED = {
  invite_id: 'invite-1',
  code: 'ABCDE-FGHJK',
  network_name: 'Home-WiFi',
  expires_at: '2026-12-05T12:30:00Z',
  created_at: '2026-12-05T12:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue([]);
});

describe('normalizeInviteCode', () => {
  it('keeps letters and digits, uppercased', () => {
    expect(normalizeInviteCode(' abcde-fghjk ')).toBe('ABCDEFGHJK');
  });
});

describe('InvitesSection', () => {
  it('creates a code, shows it once, and revokes it', async () => {
    post.mockResolvedValue(CREATED);
    del.mockResolvedValue({});
    render(<InvitesSection />);
    await waitFor(() => expect(get).toHaveBeenCalledWith(API_ROUTES.NETWORK_INVITES));
    expect(screen.getByText('No open invites.')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Create invite code'}));
    });
    expect(post).toHaveBeenCalledWith(API_ROUTES.NETWORK_INVITES);
    expect(screen.getByText('ABCDE-FGHJK')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Revoke'}));
    });
    expect(del).toHaveBeenCalledWith(API_ROUTES.NETWORK_INVITE_DETAIL('invite-1'));
    expect(screen.queryByText('ABCDE-FGHJK')).not.toBeInTheDocument();
  });

  it('shows the server error when there is no network to invite to', async () => {
    post.mockRejectedValue([
      {
        code: 'INVITE_003',
        message: 'You do not administer a WiFi network yet',
      },
    ]);
    render(<InvitesSection />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Create invite code'}));
    });

    expect(screen.getByText(/do not administer a WiFi network yet/)).toBeInTheDocument();
    expect(screen.getByText(/INVITE_003/)).toBeInTheDocument();
  });

  it('checks the code length before calling the API', async () => {
    render(<InvitesSection />);

    fireEvent.change(screen.getByLabelText('Invite code'), {
      target: {value: 'ABC'},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Join network'}));
    });

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter the 10-character code/)).toBeInTheDocument();
  });

  it('says that web Join admits the account and moves its phones', () => {
    render(<InvitesSection />);

    expect(screen.getByText(/makes your account a member/)).toBeInTheDocument();
    expect(screen.getByText(/Your phones move into it/)).toBeInTheDocument();
  });

  it('warns that the phones move before redeeming, and Cancel redeems nothing', async () => {
    render(<InvitesSection />);

    fireEvent.change(screen.getByLabelText('Invite code'), {
      target: {value: 'ABCDE-FGHJK'},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Join network'}));
    });

    expect(screen.getByRole('dialog')).toHaveTextContent('Move your phones to this network?');
    expect(screen.getByRole('dialog')).toHaveTextContent(/leave the network they are on now/);
    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('joins a network with a code', async () => {
    post.mockResolvedValue({wifi_id: 'wifi-1', network_name: 'Friends-WiFi'});
    render(<InvitesSection />);

    fireEvent.change(screen.getByLabelText('Invite code'), {
      target: {value: ' abcde-fghjk '},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Join network'}));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Yes, join'}));
    });

    expect(post).toHaveBeenCalledWith(API_ROUTES.NETWORK_JOIN, {
      code: 'abcde-fghjk',
    });
    expect(screen.getByRole('status')).toHaveTextContent('You are now a member of Friends-WiFi');
  });

  it('shows an invalid-code error in the banner, since it is not VAL_*', async () => {
    post.mockRejectedValue([
      {
        code: 'INVITE_001',
        message: 'This invite code is not valid.',
        field: 'invite_code',
      },
    ]);
    render(<InvitesSection />);

    fireEvent.change(screen.getByLabelText('Invite code'), {
      target: {value: 'ABCDE-FGHJK'},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Join network'}));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Yes, join'}));
    });

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This invite code is not valid. (INVITE_001)',
    );
  });

  it('puts a VAL_* error on the code under the field', async () => {
    post.mockRejectedValue([{code: 'VAL_002', message: 'Malformed code', field: 'code'}]);
    render(<InvitesSection />);

    fireEvent.change(screen.getByLabelText('Invite code'), {
      target: {value: 'ABCDE-FGHJK'},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Join network'}));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: 'Yes, join'}));
    });

    expect(screen.getByLabelText('Invite code')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText(/\(VAL_002\)/)).toBeNull();
    expect(screen.getByText('Malformed code')).toBeInTheDocument();
  });
});
