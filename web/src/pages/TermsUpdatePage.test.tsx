/** The updated-Terms gate in front of the dashboard. */

import {act, fireEvent, render, screen} from '@testing-library/react';
import type {ReactElement, ReactNode} from 'react';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {TERMS_GATE_STRINGS, AUTH_PAGE_STRINGS} from '@/constants/strings';

import {Gate} from '@/App';
import {AuthProvider} from '@/contexts/AuthContext';
import {TERMS_VERSION} from '@/legal/documents';
import {serveApi} from '@/test/api';
import type {Session} from '@/types/models';
import {API_ROUTES, STORAGE_KEYS} from '@/utils/constants';
import {getJson, setItem, setJson} from '@/utils/storage';

// The dashboard itself is out of scope; only whether the gate lets it through.
vi.mock('@/components/Layout', () => ({Layout: (): ReactElement => <p>dashboard</p>}));
vi.mock('@/contexts/DeviceContext', () => ({
  DeviceProvider: ({children}: {children: ReactNode}): ReactNode => children,
}));
vi.mock('@/contexts/NetworkContext', () => ({
  NetworkProvider: ({children}: {children: ReactNode}): ReactNode => children,
}));

function signIn(terms_version?: string | null): void {
  const session: Session = {
    user_id: 'user-1',
    email: 'a@example.com',
    expires_at: '2099-01-01T00:00:00Z',
  };
  setItem(STORAGE_KEYS.AUTH_TOKEN, 'jwt');
  setJson(STORAGE_KEYS.SESSION, terms_version === undefined ? session : {...session, terms_version});
}

function renderGate(): void {
  render(
    <MemoryRouter>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('Terms gate', () => {
  it('lets a session that accepted the current version straight through', () => {
    signIn(TERMS_VERSION);
    renderGate();
    expect(screen.getByText('dashboard')).toBeInTheDocument();
  });

  it.each([
    ['a stale version', '2000-01-01'],
    ['none recorded', null],
    ['a session stored before versions existed', undefined],
  ])('blocks the dashboard for %s', (_, version) => {
    signIn(version);
    renderGate();

    expect(screen.getByRole('heading', {name: TERMS_GATE_STRINGS.TITLE})).toBeInTheDocument();
    expect(screen.queryByText('dashboard')).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: TERMS_GATE_STRINGS.ACCEPT})).toBeDisabled();
  });

  it('records acceptance, updates the stored session and opens the dashboard', async () => {
    signIn('2000-01-01');
    const requests = serveApi(() => ({
      status: 200,
      content: {terms_version: TERMS_VERSION, terms_accepted_at: '2026-12-05T10:00:00Z'},
    }));
    renderGate();

    fireEvent.click(screen.getByRole('checkbox', {name: /I have read and accept/}));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: TERMS_GATE_STRINGS.ACCEPT}));
    });

    expect(requests).toEqual([
      {method: 'POST', url: API_ROUTES.ACCEPT_TERMS, body: {terms_version: TERMS_VERSION}},
    ]);
    expect(getJson<Session>(STORAGE_KEYS.SESSION)?.terms_version).toBe(TERMS_VERSION);
    expect(screen.getByText('dashboard')).toBeInTheDocument();
  });

  it('can sign out instead', async () => {
    signIn(null);
    serveApi(() => ({status: 200, content: {}}));
    renderGate();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: TERMS_GATE_STRINGS.SIGN_OUT}));
    });

    expect(screen.getByRole('heading', {name: AUTH_PAGE_STRINGS.LOGIN_TITLE})).toBeInTheDocument();
  });
});
