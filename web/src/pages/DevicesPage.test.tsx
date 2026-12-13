/** Removing a device: a refusal is shown once, in the confirmation that failed. */

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';

import {DevicesPage} from '@/pages/DevicesPage';
import type {ApiError} from '@/types/api';
import type {Device} from '@/types/models';

const PHONE: Device = {
  device_id: 'device-1',
  device_name: 'Pixel 8',
  device_type: 'android',
  device_os_version: '14',
  battery_level: 80,
  status: 'ONLINE',
  last_heartbeat: '2026-12-05T12:00:00Z',
  created_at: '2026-12-05T12:00:00Z',
  is_guest: false,
};

const REFUSED: ApiError = {code: 'DEVICE_001', message: 'Device not found'};

const remove = vi.fn(async (): Promise<void> => {
  throw [REFUSED];
});

vi.mock('@/contexts/DeviceContext', () => ({
  useDevices: () => ({
    devices: [PHONE],
    loading: false,
    loaded: true,
    errors: [],
    live: true,
    remove,
  }),
}));
vi.mock('@/hooks/usePreferences', () => ({
  usePreferences: () => ({preferences: null, setPreferences: vi.fn()}),
}));

async function failRemoval(): Promise<HTMLElement> {
  render(<DevicesPage />);
  fireEvent.click(screen.getByRole('button', {name: 'Remove Pixel 8'}));
  const dialog = screen.getByRole('dialog');
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', {name: 'Remove'}));
  });
  return dialog;
}

describe('DevicesPage removal errors', () => {
  it('draws a refused removal once, inside the confirmation', async () => {
    const dialog = await failRemoval();

    expect(screen.getAllByText(/Device not found/)).toHaveLength(1);
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Device not found (DEVICE_001)');
  });

  it('drops the error when the banner is dismissed', async () => {
    const dialog = await failRemoval();

    fireEvent.click(within(dialog).getByRole('button', {name: 'Dismiss'}));

    expect(screen.queryByText(/Device not found/)).toBeNull();
  });

  it('does not greet the next confirmation with the last one\'s error', async () => {
    const dialog = await failRemoval();
    fireEvent.click(within(dialog).getByRole('button', {name: 'Cancel'}));

    fireEvent.click(screen.getByRole('button', {name: 'Remove Pixel 8'}));

    expect(within(screen.getByRole('dialog')).queryByRole('alert')).toBeNull();
  });
});

describe('DevicesPage removal in flight', () => {
  /** Opens the confirmation and starts a removal that fails only when `refuse` is called. */
  function startRemoval(): {dialog: HTMLElement; refuse: () => Promise<void>} {
    let reject: (reason: unknown) => void = () => undefined;
    remove.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
    );
    render(<DevicesPage />);
    fireEvent.click(screen.getByRole('button', {name: 'Remove Pixel 8'}));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', {name: 'Remove'}));
    expect(within(dialog).getByRole('button', {name: 'Removing…'})).toBeDisabled();

    const refuse = async (): Promise<void> => {
      await act(async () => {
        reject([REFUSED]);
      });
    };
    return {dialog, refuse};
  }

  it('stays open on Escape, shows the refusal, and does not carry it to the next one', async () => {
    const {dialog, refuse} = startRemoval();

    fireEvent.keyDown(dialog, {key: 'Escape'});
    expect(screen.getByRole('dialog')).toBe(dialog);

    await refuse();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Device not found (DEVICE_001)');

    // Closed now that nothing is in flight; the next confirmation starts clean.
    fireEvent.keyDown(dialog, {key: 'Escape'});
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Remove Pixel 8'}));
    expect(within(screen.getByRole('dialog')).queryByRole('alert')).toBeNull();
  });

  it('stays open on a backdrop click while the removal is in flight', async () => {
    const {dialog, refuse} = startRemoval();

    const backdrop = dialog.parentElement;
    expect(backdrop).not.toBeNull();
    fireEvent.mouseDown(backdrop as HTMLElement);
    expect(screen.getByRole('dialog')).toBe(dialog);

    await refuse();
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Device not found (DEVICE_001)');
  });
});
