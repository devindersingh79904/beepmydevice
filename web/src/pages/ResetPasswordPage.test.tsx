/** The page a password-reset email links to. */

import {act, fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {beforeEach, describe, expect, it} from 'vitest';

import {RESET_PASSWORD_STRINGS} from '@/constants/strings';

import {ResetPasswordPage} from '@/pages/ResetPasswordPage';
import {serveApi} from '@/test/api';
import {API_ROUTES, ROUTES, STORAGE_KEYS} from '@/utils/constants';
import {getItem, setItem} from '@/utils/storage';

function renderAt(url: string): void {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path={ROUTES.RESET_PASSWORD} element={<ResetPasswordPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function choose(password: string, confirm = password): Promise<void> {
  fireEvent.change(screen.getByLabelText(RESET_PASSWORD_STRINGS.NEW_LABEL), {target: {value: password}});
  fireEvent.change(screen.getByLabelText(RESET_PASSWORD_STRINGS.CONFIRM_LABEL), {target: {value: confirm}});
  await act(async () => {
    fireEvent.click(screen.getByRole('button', {name: RESET_PASSWORD_STRINGS.SUBMIT}));
  });
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('ResetPasswordPage', () => {
  it('explains a link without a token, and offers sign-in', () => {
    renderAt(ROUTES.RESET_PASSWORD);

    expect(screen.getByRole('alert')).toHaveTextContent(/link is incomplete/);
    expect(screen.queryByLabelText(RESET_PASSWORD_STRINGS.NEW_LABEL)).not.toBeInTheDocument();
    expect(screen.getByRole('link', {name: RESET_PASSWORD_STRINGS.TO_SIGN_IN})).toHaveAttribute('href', ROUTES.LOGIN);
  });

  it('sets the password and confirms', async () => {
    const requests = serveApi(() => ({status: 200, content: {}}));
    renderAt(`${ROUTES.RESET_PASSWORD}?token=abc`);

    await choose('new-password-1');

    expect(requests).toEqual([
      {
        method: 'POST',
        url: API_ROUTES.RESET_PASSWORD,
        body: {token: 'abc', new_password: 'new-password-1'},
      },
    ]);
    expect(screen.getByRole('status')).toHaveTextContent(/password was changed/);
    expect(screen.getByRole('link', {name: RESET_PASSWORD_STRINGS.TO_SIGN_IN})).toBeInTheDocument();
  });

  it('checks length and confirmation before spending the link', async () => {
    const requests = serveApi(() => ({status: 200, content: {}}));
    renderAt(`${ROUTES.RESET_PASSWORD}?token=abc`);

    await choose('short');
    expect(screen.getByRole('alert')).toHaveTextContent(RESET_PASSWORD_STRINGS.tooShort(8));

    await choose('long-enough-1', 'long-enough-2');
    expect(screen.getByRole('alert')).toHaveTextContent(RESET_PASSWORD_STRINGS.MISMATCH);

    expect(requests).toHaveLength(0);
  });

  it('explains an expired link without ending a signed-in session', async () => {
    setItem(STORAGE_KEYS.AUTH_TOKEN, 'jwt');
    serveApi(() => ({
      status: 400,
      errors: [{code: 'AUTH_003', field: 'token', message: 'This reset link has expired.'}],
    }));
    renderAt(`${ROUTES.RESET_PASSWORD}?token=old`);

    await choose('new-password-1');

    expect(screen.getByRole('alert')).toHaveTextContent('This reset link has expired.');
    expect(screen.queryByLabelText(RESET_PASSWORD_STRINGS.NEW_LABEL)).not.toBeInTheDocument();
    expect(getItem(STORAGE_KEYS.AUTH_TOKEN)).toBe('jwt');
  });

  it('shows VAL_004 on the password field', async () => {
    serveApi(() => ({
      status: 422,
      errors: [{code: 'VAL_004', field: 'new_password', message: 'Password too weak'}],
    }));
    renderAt(`${ROUTES.RESET_PASSWORD}?token=abc`);

    await choose('new-password-1');

    expect(screen.getByRole('alert')).toHaveTextContent('Password too weak');
    expect(screen.getByLabelText(RESET_PASSWORD_STRINGS.NEW_LABEL)).toBeInTheDocument();
  });
});
