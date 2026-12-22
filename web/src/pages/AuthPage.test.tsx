/** Sign-up: the Terms box gates the form, and its version travels with the request. */

import {act, fireEvent, render, screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach, describe, expect, it} from 'vitest';

import {AUTH_PAGE_STRINGS} from '@/constants/strings';

import {AuthProvider} from '@/contexts/AuthContext';
import {LEGAL, TERMS_VERSION} from '@/legal/documents';
import {AuthPage} from '@/pages/AuthPage';
import {serveApi} from '@/test/api';
import type {Reply} from '@/test/api';
import type {Session} from '@/types/models';
import {API_ROUTES, STORAGE_KEYS} from '@/utils/constants';
import {getJson} from '@/utils/storage';

const TOKEN = {
  user_id: 'user-1',
  token: 'jwt',
  token_type: 'bearer',
  expires_at: '2099-01-01T00:00:00Z',
  terms_version: TERMS_VERSION,
};

function renderSignUp(): void {
  render(
    <MemoryRouter>
      <AuthProvider>
        <AuthPage />
      </AuthProvider>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', {name: AUTH_PAGE_STRINGS.TO_REGISTER}));
  fireEvent.change(screen.getByLabelText(AUTH_PAGE_STRINGS.EMAIL_LABEL), {target: {value: 'a@example.com'}});
  fireEvent.change(screen.getByLabelText(AUTH_PAGE_STRINGS.PASSWORD_LABEL), {target: {value: 'password123'}});
  fireEvent.change(screen.getByLabelText(AUTH_PAGE_STRINGS.CONFIRM_LABEL), {target: {value: 'password123'}});
}

const consent = (): HTMLElement => screen.getByRole('checkbox', {name: /I have read and accept/});
const submit = (): HTMLElement => screen.getByRole('button', {name: AUTH_PAGE_STRINGS.TO_REGISTER});

beforeEach(() => {
  window.localStorage.clear();
});

describe('AuthPage sign-up', () => {
  it('starts unticked, links both documents, and stays disabled until ticked', () => {
    serveApi(() => ({status: 200, content: TOKEN}));
    renderSignUp();

    expect(consent()).toHaveAttribute('aria-checked', 'false');
    expect(submit()).toBeDisabled();
    // getByRole fails on a second match: each document is linked once, not again in a footer.
    expect(screen.getByRole('link', {name: new RegExp(LEGAL.documents.terms.title)})).toHaveAttribute(
      'href',
      '/terms',
    );
    expect(screen.getByRole('link', {name: new RegExp(LEGAL.documents.privacy.title)})).toHaveAttribute(
      'href',
      '/privacy',
    );

    fireEvent.click(consent());
    expect(submit()).toBeEnabled();
  });

  it('sends the current terms_version and stores the accepted one', async () => {
    const requests = serveApi(() => ({status: 200, content: TOKEN}));
    renderSignUp();
    fireEvent.click(consent());

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(requests).toEqual([
      {
        method: 'POST',
        url: API_ROUTES.REGISTER,
        body: {email: 'a@example.com', password: 'password123', terms_version: TERMS_VERSION},
      },
    ]);
    expect(getJson<Session>(STORAGE_KEYS.SESSION)?.terms_version).toBe(TERMS_VERSION);
  });

  it('shows VAL_005 against the checkbox', async () => {
    const reply: Reply = {
      status: 422,
      errors: [{code: 'VAL_005', field: 'terms_version', message: 'Accept the current Terms.'}],
    };
    serveApi(() => reply);
    renderSignUp();
    fireEvent.click(consent());

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Accept the current Terms.');
  });
});
