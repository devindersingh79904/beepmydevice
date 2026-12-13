/**
 * The gate scopes everything behind it to one account: a session that changes
 * from one user straight to another (another tab signed in as someone else,
 * with no signed-out render between) must not keep the first user's devices,
 * network or status socket.
 */

import {act, render, screen, waitFor} from '@testing-library/react';
import type {ReactElement} from 'react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {Gate} from '@/App';
import {useDevices} from '@/contexts/DeviceContext';
import {useNetwork} from '@/contexts/NetworkContext';
import {TERMS_VERSION} from '@/legal/documents';
import {serveApi} from '@/test/api';
import type {Reply} from '@/test/api';
import {makeDevice, makeNetwork} from '@/test/fixtures';
import {API_ROUTES, STORAGE_KEYS} from '@/utils/constants';
import {removeItem, setItem} from '@/utils/storage';

interface FakeSession {
  user_id: string;
  email: string;
  terms_version: string;
}

const auth = vi.hoisted(() => ({session: null as FakeSession | null}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({session: auth.session, restoring: false}),
  AuthProvider: ({children}: {children: ReactElement}) => children,
}));

// The chrome and the page are not under test; a probe of the providers is.
vi.mock('@/components/Layout', async () => {
  const {Outlet} = await import('react-router-dom');
  return {Layout: () => <Outlet />};
});
vi.mock('@/pages/DashboardPage', () => ({DashboardPage: () => <Probe />}));

function Probe(): ReactElement {
  const {devices} = useDevices();
  const {network} = useNetwork();
  return (
    <p data-testid="probe">
      {devices.map(item => item.device_id).join(',')}|{network?.name ?? ''}
    </p>
  );
}

function probe(): string {
  return screen.getByTestId('probe').textContent ?? '';
}

/** Which account the fake backend is answering for. */
let who: 'a' | 'b';
let sockets = 0;

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    sockets += 1;
  }
  send(): void {}
  close(): void {}
}

function sessionOf(user: 'a' | 'b'): FakeSession {
  return {user_id: `user-${user}`, email: `${user}@example.com`, terms_version: TERMS_VERSION};
}

function gate(): ReactElement {
  return (
    <MemoryRouter initialEntries={['/']}>
      <Gate />
    </MemoryRouter>
  );
}

beforeEach(() => {
  who = 'a';
  sockets = 0;
  auth.session = sessionOf('a');
  vi.stubGlobal('WebSocket', FakeSocket);
  setItem(STORAGE_KEYS.AUTH_TOKEN, 'jwt');
  serveApi(({url}): Reply => {
    if (url === API_ROUTES.DEVICE_LIST) {
      return {status: 200, content: [makeDevice({device_id: `${who}-phone`})]};
    }
    if (url === API_ROUTES.NETWORK_CURRENT) {
      return {status: 200, content: makeNetwork({name: `${who}-home`})};
    }
    return {status: 200, content: []};
  });
});

afterEach(() => {
  removeItem(STORAGE_KEYS.AUTH_TOKEN);
  vi.unstubAllGlobals();
});

describe('Gate', () => {
  it('drops one user’s devices, network and socket when the session switches straight to another', async () => {
    const view = render(gate());
    await waitFor(() => expect(probe()).toBe('a-phone|a-home'));
    await waitFor(() => expect(sockets).toBe(1));

    who = 'b';
    auth.session = sessionOf('b');
    view.rerender(gate());

    // Nothing of A's survives the switch, even before B's answers land.
    expect(probe()).toBe('|');
    await waitFor(() => expect(probe()).toBe('b-phone|b-home'));
    await waitFor(() => expect(sockets).toBe(2));
  });

  it('keeps its state across a rerender for the same user', async () => {
    const view = render(gate());
    await waitFor(() => expect(probe()).toBe('a-phone|a-home'));

    auth.session = {...sessionOf('a')};
    await act(async () => {
      view.rerender(gate());
    });

    expect(probe()).toBe('a-phone|a-home');
  });
});
