/** R-007: a tab follows the session other tabs sign in, out, or renew. */

import {act, render, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {beforeEach, describe, expect, it} from 'vitest';

import {AuthProvider, useAuth} from '@/contexts/AuthContext';
import type {Session} from '@/types/models';
import {STORAGE_KEYS} from '@/utils/constants';
import {setJson} from '@/utils/storage';

const SESSION: Session = {
  user_id: 'user-1',
  email: 'a@example.com',
  expires_at: '2099-01-01T00:00:00Z',
  terms_version: '2026-12-13',
};

let renders: Session[] = [];

function Probe(): ReactElement {
  const {session} = useAuth();
  if (session !== null && renders[renders.length - 1] !== session) {
    renders.push(session);
  }
  return <p data-testid="probe">{session === null ? 'signed out' : session.email}</p>;
}

/** What another tab writing the session looks like to this one. */
function otherTab(write: () => void): void {
  act(() => {
    write();
    window.dispatchEvent(new StorageEvent('storage', {key: STORAGE_KEYS.SESSION}));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  renders = [];
  setJson(STORAGE_KEYS.SESSION, SESSION);
});

describe('AuthProvider across tabs', () => {
  it('signs out when another tab signs out', () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('a@example.com');

    otherTab(() => window.localStorage.removeItem(STORAGE_KEYS.SESSION));

    expect(screen.getByTestId('probe')).toHaveTextContent('signed out');
  });

  it('follows a sign-in in another tab', () => {
    window.localStorage.clear();
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    otherTab(() => setJson(STORAGE_KEYS.SESSION, {...SESSION, email: 'b@example.com'}));

    expect(screen.getByTestId('probe')).toHaveTextContent('b@example.com');
  });

  it('keeps the same session object when another tab only renewed it', () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    otherTab(() => setJson(STORAGE_KEYS.SESSION, {...SESSION, expires_at: '2099-02-01T00:00:00Z'}));

    // One object throughout: nothing keyed on the session refetches.
    expect(renders).toHaveLength(1);
  });
});
