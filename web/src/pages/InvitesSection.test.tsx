/** Invites: issuing, showing, revoking and redeeming codes. */

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {INVITE_STRINGS} from '@/constants/strings';

import {InvitesSection} from '@/pages/InvitesSection';
import {makeNetwork} from '@/test/fixtures';
import type {NetworkRecord} from '@/types/models';
import {normalizeInviteCode} from '@/utils/invites';
import {API_ROUTES} from '@/utils/constants';

/** The caller's network record; Create is drawn only while it says admin. */
let network: NetworkRecord | null;

vi.mock('@/contexts/NetworkContext', () => ({
  useNetwork: () => ({network, loaded: true, errors: [], rename: vi.fn(), reload: vi.fn()}),
}));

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
  network = makeNetwork({is_admin: true});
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
    expect(screen.getByText(INVITE_STRINGS.NO_OPEN)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.CREATE_BUTTON}));
    });
    expect(post).toHaveBeenCalledWith(API_ROUTES.NETWORK_INVITES);
    expect(screen.getByText('ABCDE-FGHJK')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.REVOKE_BUTTON}));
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
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.CREATE_BUTTON}));
    });

    expect(screen.getByText(/do not administer a WiFi network yet/)).toBeInTheDocument();
    expect(screen.getByText(/INVITE_003/)).toBeInTheDocument();
  });

  it('offers a member only Join: issuing codes is the admin\'s', () => {
    network = makeNetwork({is_admin: false});
    render(<InvitesSection />);

    expect(screen.queryByRole('button', {name: INVITE_STRINGS.CREATE_BUTTON})).toBeNull();
    expect(screen.queryByText(INVITE_STRINGS.OPEN_HEADING)).toBeNull();
    expect(get).not.toHaveBeenCalled();
    expect(screen.getByRole('button', {name: INVITE_STRINGS.JOIN_BUTTON})).toBeInTheDocument();
  });

  it('offers no Create without a network to invite to', () => {
    network = null;
    render(<InvitesSection />);

    expect(screen.queryByRole('button', {name: INVITE_STRINGS.CREATE_BUTTON})).toBeNull();
    expect(screen.getByRole('button', {name: INVITE_STRINGS.JOIN_BUTTON})).toBeInTheDocument();
  });

  it('checks the code length before calling the API', async () => {
    render(<InvitesSection />);

    fireEvent.change(screen.getByLabelText(INVITE_STRINGS.CODE_LABEL), {
      target: {value: 'ABC'},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.JOIN_BUTTON}));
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

    fireEvent.change(screen.getByLabelText(INVITE_STRINGS.CODE_LABEL), {
      target: {value: 'ABCDE-FGHJK'},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.JOIN_BUTTON}));
    });

    expect(screen.getByRole('dialog')).toHaveTextContent(INVITE_STRINGS.CONFIRM_JOIN_TITLE);
    expect(screen.getByRole('dialog')).toHaveTextContent(/leave the network they are on now/);
    fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.CANCEL}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('joins a network with a code', async () => {
    post.mockResolvedValue({wifi_id: 'wifi-1', network_name: 'Friends-WiFi'});
    render(<InvitesSection />);

    fireEvent.change(screen.getByLabelText(INVITE_STRINGS.CODE_LABEL), {
      target: {value: ' abcde-fghjk '},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.JOIN_BUTTON}));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.CONFIRM_JOIN_BUTTON}));
    });

    expect(post).toHaveBeenCalledWith(API_ROUTES.NETWORK_JOIN, {
      code: 'abcde-fghjk',
    });
    expect(screen.getByRole('status')).toHaveTextContent(INVITE_STRINGS.joined('Friends-WiFi'));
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

    fireEvent.change(screen.getByLabelText(INVITE_STRINGS.CODE_LABEL), {
      target: {value: 'ABCDE-FGHJK'},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.JOIN_BUTTON}));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.CONFIRM_JOIN_BUTTON}));
    });

    expect(screen.getByRole('alert')).toHaveTextContent(
      'This invite code is not valid. (INVITE_001)',
    );
  });

  it('puts a VAL_* error on the code under the field', async () => {
    post.mockRejectedValue([{code: 'VAL_002', message: 'Malformed code', field: 'code'}]);
    render(<InvitesSection />);

    fireEvent.change(screen.getByLabelText(INVITE_STRINGS.CODE_LABEL), {
      target: {value: 'ABCDE-FGHJK'},
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.JOIN_BUTTON}));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: INVITE_STRINGS.CONFIRM_JOIN_BUTTON}));
    });

    expect(screen.getByLabelText(INVITE_STRINGS.CODE_LABEL)).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText(/\(VAL_002\)/)).toBeNull();
    expect(screen.getByText('Malformed code')).toBeInTheDocument();
  });
});
