/** Account deletion: a wrong password keeps the session; success ends it with a notice. */

import {act, fireEvent, render, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {DeleteAccountDialog} from '@/components/DeleteAccountDialog';
import {AUTH_STRINGS, DELETE_ACCOUNT_STRINGS} from '@/constants/strings';
import {AuthProvider, useAuth} from '@/contexts/AuthContext';
import {TERMS_VERSION} from '@/legal/documents';
import {serveApi} from '@/test/api';
import {API_ROUTES, STORAGE_KEYS} from '@/utils/constants';
import {getItem, setItem, setJson} from '@/utils/storage';

function Probe(): ReactElement {
  const {session, notice} = useAuth();
  return (
    <p data-testid="probe">
      {session === null ? 'signed out' : 'signed in'} | {notice ?? 'no notice'}
    </p>
  );
}

function renderDialog(): void {
  render(
    <AuthProvider>
      <Probe />
      <DeleteAccountDialog onClose={vi.fn()} />
    </AuthProvider>,
  );
}

async function confirmWith(password: string): Promise<void> {
  fireEvent.change(screen.getByLabelText(DELETE_ACCOUNT_STRINGS.PASSWORD_LABEL), {target: {value: password}});
  await act(async () => {
    fireEvent.click(screen.getByRole('button', {name: DELETE_ACCOUNT_STRINGS.CONFIRM}));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  setItem(STORAGE_KEYS.AUTH_TOKEN, 'jwt');
  setJson(STORAGE_KEYS.SESSION, {
    user_id: 'user-1',
    email: 'a@example.com',
    expires_at: '2099-01-01T00:00:00Z',
    terms_version: TERMS_VERSION,
  });
});

describe('DeleteAccountDialog', () => {
  it('says what is deleted and that it cannot be undone', () => {
    serveApi(() => ({status: 200}));
    renderDialog();

    const dialog = screen.getByRole('dialog', {name: DELETE_ACCOUNT_STRINGS.TITLE});
    expect(dialog).toHaveTextContent(/every network you own/);
    expect(dialog).toHaveTextContent(/cannot be undone/);
    expect(screen.getByRole('button', {name: DELETE_ACCOUNT_STRINGS.CONFIRM})).toBeDisabled();
  });

  it('shows a wrong password in the banner, with its code, and stays signed in', async () => {
    serveApi(() => ({
      status: 401,
      errors: [{code: 'AUTH_001', field: 'password', message: 'Incorrect password'}],
    }));
    renderDialog();

    await confirmWith('wrong');

    // FE-010: AUTH_001 is not VAL_*, so it is a banner even though it names a field.
    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect password (AUTH_001)');
    expect(screen.getByTestId('probe')).toHaveTextContent('signed in');
    expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('jwt');
  });

  it('deletes with the password, clears the session and leaves a notice', async () => {
    const requests = serveApi(() => ({status: 200, content: {}}));
    renderDialog();

    await confirmWith('right-password');

    expect(requests).toEqual([
      {method: 'DELETE', url: API_ROUTES.ACCOUNT, body: {password: 'right-password'}},
    ]);
    expect(screen.getByTestId('probe')).toHaveTextContent(
      `signed out | ${AUTH_STRINGS.ACCOUNT_DELETED}`,
    );
    expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBeNull();
    expect(getItem(STORAGE_KEYS.SESSION)).toBeNull();
  });
});
