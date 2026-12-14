/**
 * Settings: no control for a feature the API does not serve (FEAT-008), and
 * the network record with Rename for its admin (FEAT-009).
 */

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {COMMON_STRINGS, NETWORK_STRINGS, SETTINGS_STRINGS} from '@/constants/strings';
import {AuthProvider} from '@/contexts/AuthContext';
import {NetworkProvider} from '@/contexts/NetworkContext';
import {SettingsPage} from '@/pages/SettingsPage';
import {serveApi} from '@/test/api';
import type {Reply, Request} from '@/test/api';
import {makeNetwork} from '@/test/fixtures';
import type {NetworkRecord} from '@/types/models';
import {API_ROUTES, NETWORK_NAME_MAX_LENGTH, STORAGE_KEYS} from '@/utils/constants';
import {setJson} from '@/utils/storage';

vi.mock('@/contexts/DeviceContext', () => ({
  useDevices: () => ({devices: [], revision: 0, refresh: vi.fn(), remove: vi.fn()}),
}));

let record: NetworkRecord | null;
let renameReply: Reply;
let profileDisplayName: string | null;
let requests: Request[];

function serve(): void {
  requests = serveApi((request): Reply => {
    if (request.url === API_ROUTES.PROFILE) {
      if (request.method === 'PATCH') {
        profileDisplayName = (request.body as {display_name: string | null}).display_name;
      }
      return {
        status: 200,
        content: {user_id: 'user-1', email: 'a@example.com', display_name: profileDisplayName},
      };
    }
    if (request.url !== API_ROUTES.NETWORK_CURRENT) {
      return {status: 200, content: []};
    }
    if (request.method === 'PATCH') {
      if (renameReply.status === 200 && record !== null) {
        record = {...record, name: (request.body as {name: string}).name};
      }
      return renameReply;
    }
    return record === null
      ? {status: 404, errors: [{code: 'NETWORK_002', message: 'No network'}]}
      : {status: 200, content: record};
  });
}

function renderSettings(): void {
  render(
    <AuthProvider>
      <NetworkProvider>
        <SettingsPage />
      </NetworkProvider>
    </AuthProvider>,
  );
}

async function openNetwork(): Promise<void> {
  renderSettings();
  fireEvent.click(screen.getByRole('button', {name: NETWORK_STRINGS.NAV_LABEL}));
  await waitFor(() => expect(screen.queryByText(NETWORK_STRINGS.INTRO)).not.toBeNull());
}

async function rename(to: string): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', {name: NETWORK_STRINGS.RENAME}));
  const dialog = screen.getByRole('dialog', {name: NETWORK_STRINGS.RENAME_TITLE});
  fireEvent.change(within(dialog).getByLabelText(NETWORK_STRINGS.NAME_LABEL), {target: {value: to}});
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', {name: COMMON_STRINGS.SAVE}));
  });
  return dialog;
}

function patches(): Request[] {
  return requests.filter(request => request.method === 'PATCH');
}

beforeEach(() => {
  window.localStorage.clear();
  setJson(STORAGE_KEYS.SESSION, {
    user_id: 'user-1',
    email: 'a@example.com',
    expires_at: '2099-01-01T00:00:00Z',
    terms_version: '2026-12-13',
  });
  record = makeNetwork();
  renameReply = {status: 200, content: {}};
  profileDisplayName = 'Devinder';
  serve();
});

describe('SettingsPage account', () => {
  it('loads and updates the profile display name (FEAT-008, BMD-4)', async () => {
    renderSettings();
    const input = (await screen.findByLabelText(
      SETTINGS_STRINGS.DISPLAY_NAME_LABEL,
    )) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe('Devinder'));

    fireEvent.change(input, {target: {value: 'Devinder S.'}});
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: SETTINGS_STRINGS.SAVE_PROFILE}));
    });

    await waitFor(() => expect(screen.queryByText(SETTINGS_STRINGS.PROFILE_SAVED)).not.toBeNull());
    expect(profileDisplayName).toBe('Devinder S.');
  });
  it('draws no profile photo upload controls', () => {
    renderSettings();

    expect(screen.getByRole('heading', {name: SETTINGS_STRINGS.ACCOUNT_TITLE})).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: /upload photo/i})).toBeNull();
  });
});

describe('SettingsPage network (FEAT-009)', () => {
  it('shows the name, the WiFi name and every router MAC', async () => {
    record = makeNetwork({bssids: ['10:20:30:40:50:60', '10:20:30:40:50:61']});
    await openNetwork();

    expect(await screen.findByText('Home')).toBeInTheDocument();
    expect(screen.getByText(NETWORK_STRINGS.ssid('Home-WiFi'))).toBeInTheDocument();
    expect(
      screen.getByText(NETWORK_STRINGS.routerMacs('10:20:30:40:50:60, 10:20:30:40:50:61')),
    ).toBeInTheDocument();
    expect(screen.getByText(NETWORK_STRINGS.ROLE_ADMIN)).toBeInTheDocument();
  });

  it('counts invited members only, since the server does not count the admin', async () => {
    record = makeNetwork({member_count: 2});
    await openNetwork();

    expect(await screen.findByText(/^2 invited members · /)).toBeInTheDocument();
  });

  it.each([
    [0, 'No invited members'],
    [1, '1 invited member'],
    [3, '3 invited members'],
  ])('words a member_count of %i as "%s"', (count, words) => {
    expect(NETWORK_STRINGS.memberCount(count)).toBe(words);
  });

  it('renames for the admin, then shows the saved name', async () => {
    await openNetwork();

    await rename('  Cabin  ');

    expect(patches()).toHaveLength(1);
    expect(patches()[0]?.body).toEqual({name: 'Cabin'});
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Cabin')).toBeInTheDocument();
  });

  it('draws no Rename for a member, and says why', async () => {
    record = makeNetwork({is_admin: false});
    await openNetwork();

    expect(await screen.findByText(NETWORK_STRINGS.ROLE_MEMBER)).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: NETWORK_STRINGS.RENAME})).toBeNull();
  });

  it('checks the length before sending', async () => {
    await openNetwork();

    const dialog = await rename('   ');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(NETWORK_STRINGS.nameLength);

    fireEvent.change(within(dialog).getByLabelText(NETWORK_STRINGS.NAME_LABEL), {
      target: {value: 'x'.repeat(NETWORK_NAME_MAX_LENGTH + 1)},
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', {name: COMMON_STRINGS.SAVE}));
    });
    expect(patches()).toHaveLength(0);
  });

  it('puts a VAL_* refusal under the name field and keeps the dialog open', async () => {
    renameReply = {
      status: 422,
      errors: [{code: 'VAL_002', message: 'Name is not valid', field: 'name'}],
    };
    await openNetwork();

    const dialog = await rename('Cabin');

    expect(within(dialog).getByText('Name is not valid')).toHaveAttribute('id', 'network-name-error');
    expect(screen.getByRole('dialog', {name: NETWORK_STRINGS.RENAME_TITLE})).toBe(dialog);
  });

  it('shows a refusal to a non-admin as a banner with its code', async () => {
    renameReply = {status: 403, errors: [{code: 'NETWORK_003', message: 'Only the admin can rename'}]};
    await openNetwork();

    const dialog = await rename('Cabin');

    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Only the admin can rename (NETWORK_003)',
    );
  });

  it('says there is no network yet, without an error, on NETWORK_002', async () => {
    record = null;
    await openNetwork();

    expect(await screen.findByText(NETWORK_STRINGS.NONE_TITLE)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', {name: NETWORK_STRINGS.RENAME})).toBeNull();
  });
});
