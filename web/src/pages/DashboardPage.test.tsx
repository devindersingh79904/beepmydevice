/** FE-006: each registered device is shown once; the WiFi panel holds only what was discovered. */

import {fireEvent, render, screen, within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {describe, expect, it, vi} from 'vitest';

import {DASHBOARD_STRINGS, DEVICES_STRINGS} from '@/constants/strings';
import {DashboardPage} from '@/pages/DashboardPage';
import {makeNetwork} from '@/test/fixtures';
import type {Device, DiscoveredDevice} from '@/types/models';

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

/** On another WiFi network: the one status that blocks an alert. */
const ELSEWHERE: Device = {...PHONE, device_id: 'device-2', device_name: 'Travel phone', status: 'UNKNOWN'};

const TV: DiscoveredDevice = {
  discovered_id: 'seen-1',
  ip_address: '192.168.1.20',
  device_name: 'Living room TV',
  device_type: 'tv',
  discovered_via: 'MDNS',
  first_seen: '2026-12-05T12:00:00Z',
  last_seen: '2026-12-05T12:00:00Z',
};

vi.mock('@/contexts/DeviceContext', () => ({
  useDevices: () => ({devices: [PHONE, ELSEWHERE], loading: false, loaded: true, errors: [], live: true}),
}));
vi.mock('@/hooks/useAlerts', () => ({useAlerts: () => ({alerts: []})}));
vi.mock('@/contexts/NetworkContext', () => ({
  useNetwork: () => ({network: makeNetwork({name: 'Grandma-WiFi'}), loaded: true, errors: []}),
}));
const openedDetails = vi.fn();
vi.mock('@/components/DeviceDetailDrawer', () => ({
  DeviceDetailDrawer: ({deviceId}: {deviceId: string}): null => {
    openedDetails(deviceId);
    return null;
  },
}));
vi.mock('@/hooks/useDiscovered', () => ({
  useDiscovered: () => ({
    discovered: [TV],
    loading: false,
    loaded: true,
    errors: [],
    ignore: vi.fn(),
    refresh: vi.fn(),
  }),
}));

describe('DashboardPage', () => {
  it('lists a registered phone once, and only discovered devices under the WiFi panel', () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    expect(screen.getAllByText('Pixel 8')).toHaveLength(1);
    const wifiPanel = screen
      .getByRole('heading', {name: DASHBOARD_STRINGS.WIFI_TITLE})
      .closest('section') as HTMLElement;
    expect(within(wifiPanel).queryByText('Pixel 8')).toBeNull();
    expect(within(wifiPanel).getByText('Living room TV')).toBeInTheDocument();
  });

  it('explains a disabled Send by network, not by heartbeat (FE-013)', () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    const row = screen.getByText('Travel phone').closest('tr') as HTMLElement;
    const send = within(row).getByRole('button', {name: DASHBOARD_STRINGS.SEND_ALERT});
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute('title', DASHBOARD_STRINGS.NOT_ALERTABLE_HINT);
  });

  it('names the network in the WiFi tile (FEAT-009)', () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    const tile = screen.getByText(DASHBOARD_STRINGS.NETWORK_LABEL).closest('.stat') as HTMLElement;
    expect(within(tile).getByText('Grandma-WiFi')).toBeInTheDocument();
    expect(within(tile).getByText(DASHBOARD_STRINGS.FEED_LIVE_NOTE)).toBeInTheDocument();
  });

  it('opens the details of the device a row names (FEAT-013)', () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', {name: DEVICES_STRINGS.detailsLabel('Travel phone')}));

    expect(openedDetails).toHaveBeenLastCalledWith('device-2');
  });
});
