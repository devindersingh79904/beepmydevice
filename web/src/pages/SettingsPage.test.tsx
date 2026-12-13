/** FEAT-008/009: no control is drawn for a feature the API does not serve. */

import {fireEvent, render, screen} from '@testing-library/react';
import {beforeEach, describe, expect, it} from 'vitest';

import {AuthProvider} from '@/contexts/AuthContext';
import {SettingsPage} from '@/pages/SettingsPage';
import {STORAGE_KEYS} from '@/utils/constants';
import {setJson} from '@/utils/storage';

function renderSettings(): void {
  render(
    <AuthProvider>
      <SettingsPage />
    </AuthProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  setJson(STORAGE_KEYS.SESSION, {
    user_id: 'user-1',
    email: 'a@example.com',
    expires_at: '2099-01-01T00:00:00Z',
    terms_version: '2026-12-13',
  });
});

describe('SettingsPage', () => {
  it('draws no profile name or photo controls on Account', () => {
    renderSettings();

    expect(screen.queryByText('Display name')).toBeNull();
    expect(screen.queryByRole('button', {name: /upload photo/i})).toBeNull();
    expect(screen.queryByText(/not available yet/i)).toBeNull();
  });

  it('draws no rename control on WiFi networks', () => {
    renderSettings();

    fireEvent.click(screen.getByRole('button', {name: 'WiFi networks'}));

    expect(screen.queryByRole('button', {name: 'Rename'})).toBeNull();
    expect(screen.queryByText(/not available yet/i)).toBeNull();
  });
});
