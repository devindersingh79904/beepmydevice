/** The send-alert modal refuses a selection the server would 422 on, and says why. */

import {fireEvent, render, screen} from '@testing-library/react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {SendAlertDialog} from '@/components/SendAlertDialog';
import {serveApi} from '@/test/api';
import type {Device} from '@/types/models';
import {MAX_ALERT_TARGETS} from '@/utils/constants';

function devices(count: number): Device[] {
  return Array.from({length: count}, (_unused, index) => ({
    device_id: `device-${index}`,
    device_name: `Phone ${index}`,
    device_type: 'android' as const,
    device_os_version: '14',
    battery_level: 80,
    status: 'ONLINE' as const,
    last_heartbeat: new Date().toISOString(),
    created_at: new Date().toISOString(),
    is_guest: false,
  }));
}

function renderDialog(list: Device[]): void {
  render(
    <SendAlertDialog
      devices={list}
      preferences={null}
      onPreferencesChange={vi.fn()}
      onClose={vi.fn()}
    />,
  );
}

beforeEach(() => {
  serveApi(() => ({status: 200}));
});

describe('SendAlertDialog target limit', () => {
  it('disables sending and explains when more than the limit is selected', () => {
    renderDialog(devices(MAX_ALERT_TARGETS + 1));

    fireEvent.click(screen.getByLabelText('Select all devices'));

    expect(
      screen.getByRole('button', {name: `Send to ${MAX_ALERT_TARGETS + 1}`}),
    ).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/at most 100 devices/);
  });

  it('allows the whole network through an empty selection', () => {
    renderDialog(devices(MAX_ALERT_TARGETS + 1));

    expect(
      screen.getByRole('button', {name: `Send to all ${MAX_ALERT_TARGETS + 1}`}),
    ).toBeEnabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('allows a selection at the limit', () => {
    renderDialog(devices(MAX_ALERT_TARGETS));

    fireEvent.click(screen.getByLabelText('Select all devices'));

    expect(
      screen.getByRole('button', {name: `Send to ${MAX_ALERT_TARGETS}`}),
    ).toBeEnabled();
  });
});
