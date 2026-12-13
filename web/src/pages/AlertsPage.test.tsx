/** FEAT-005: alert details show each target's own outcome, RECEIVED included. */

import {fireEvent, render, screen, within} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';

import {AlertsPage} from '@/pages/AlertsPage';
import type {AlertLog, Device} from '@/types/models';

const PHONE: Device = {
  device_id: 'device-a',
  device_name: 'Pixel 8',
  device_type: 'android',
  device_os_version: '14',
  battery_level: 80,
  status: 'ONLINE',
  last_heartbeat: '2026-12-05T12:00:00Z',
  created_at: '2026-12-05T12:00:00Z',
  is_guest: false,
};
const TABLET: Device = {...PHONE, device_id: 'device-b', device_name: 'Kitchen iPad'};
const LAPTOP: Device = {...PHONE, device_id: 'device-c', device_name: 'Work laptop'};

const RECEIVED: AlertLog = {
  alert_id: 'alert-1',
  target_devices: ['device-a', 'device-b', 'device-c'],
  status: 'RECEIVED',
  created_at: '2026-12-05T12:00:00Z',
  deliveries: [
    {device_id: 'device-a', status: 'RECEIVED', error_code: null, received_at: '2026-12-05T12:00:04Z'},
    {device_id: 'device-b', status: 'SUPPRESSED', error_code: 'ALERT_006', received_at: null},
    {device_id: 'device-c', status: 'FAILED', error_code: 'ALERT_004', received_at: null},
  ],
};
const LEGACY: AlertLog = {
  alert_id: 'alert-0',
  target_devices: ['device-a'],
  status: 'SENT',
  created_at: '2026-12-04T12:00:00Z',
  deliveries: [],
};

vi.mock('@/contexts/DeviceContext', () => ({
  useDevices: () => ({devices: [PHONE, TABLET, LAPTOP]}),
}));
vi.mock('@/hooks/useAlerts', () => ({
  useAlerts: () => ({
    alerts: [RECEIVED, LEGACY],
    pagination: null,
    loading: false,
    loaded: true,
    errors: [],
    page: 1,
    setPage: vi.fn(),
  }),
}));

function openDetails(index: number): HTMLElement {
  render(<AlertsPage />);
  const view = screen.getAllByRole('button', {name: 'View'})[index];
  if (view === undefined) {
    throw new Error('no View button');
  }
  fireEvent.click(view);
  return screen.getByRole('dialog', {name: 'Alert details'});
}

describe('AlertsPage details', () => {
  it('shows received, notifications off and failed per device', () => {
    const dialog = openDetails(0);
    const list = within(dialog).getByRole('list', {name: 'Sent to'});

    const row = (name: string): HTMLElement =>
      within(list).getByText(name).closest('li') as HTMLElement;
    expect(row('Pixel 8')).toHaveTextContent('Received');
    expect(row('Kitchen iPad')).toHaveTextContent('Notifications off');
    expect(row('Work laptop')).toHaveTextContent('Failed (ALERT_004)');
    expect(dialog).not.toHaveTextContent(/Phase 1/);
  });

  it('says when an alert predates per-device records', () => {
    const dialog = openDetails(1);

    expect(dialog).toHaveTextContent('Not recorded');
    expect(dialog).toHaveTextContent(/predates per-device records/);
  });
});

describe('AlertsPage outcome filter', () => {
  function filterBy(label: string): void {
    render(<AlertsPage />);
    fireEvent.change(screen.getByLabelText('Target outcome'), {
      target: {value: (screen.getByRole('option', {name: label}) as HTMLOptionElement).value},
    });
  }

  it('finds alerts with a target that had notifications off', () => {
    filterBy('Notifications off');

    expect(screen.getAllByRole('button', {name: 'View'})).toHaveLength(1);
    expect(screen.getByText('Pixel 8, Kitchen iPad, Work laptop')).toBeInTheDocument();
  });

  it('finds received alerts from deliveries, and older alerts by their status', () => {
    filterBy('Received');
    expect(screen.getAllByRole('button', {name: 'View'})).toHaveLength(1);
  });

  it('keeps an older SENT alert under Sent', () => {
    filterBy('Sent');
    // RECEIVED has no SENT delivery; LEGACY is SENT overall.
    expect(screen.getAllByRole('button', {name: 'View'})).toHaveLength(1);
    expect(screen.getByRole('cell', {name: 'Pixel 8'})).toBeInTheDocument();
  });
});
