/**
 * FEAT-013: one device's details. Its facts, its own outcome in each alert
 * (not the alert's overall status), Send alert by `isAlertable`, Remove for
 * the admin only, and "gone" once the server stops showing it (BE-027).
 */

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import type {ReactElement} from 'react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {DeviceDetailDrawer} from '@/components/DeviceDetailDrawer';
import {
  ALERT_STRINGS,
  COMMON_STRINGS,
  DASHBOARD_STRINGS,
  DELIVERY_STATUS_LABEL,
  DEVICE_DETAIL_STRINGS as T,
  DEVICE_STATUS_LABEL,
} from '@/constants/strings';
import {serveApi} from '@/test/api';
import type {Reply, Request} from '@/test/api';
import {makeAlert, makeDevice, makeNetwork} from '@/test/fixtures';
import type {AlertLog} from '@/types/models';
import {API_ROUTES} from '@/utils/constants';

const state = vi.hoisted(() => ({
  listed: [] as unknown[],
  revision: 0,
  isAdmin: true,
  remove: (() => Promise.resolve()) as (id: string) => Promise<void>,
}));

vi.mock('@/contexts/DeviceContext', () => ({
  useDevices: () => ({devices: state.listed, revision: state.revision, remove: state.remove}),
}));
vi.mock('@/contexts/NetworkContext', () => ({
  useNetwork: () => ({network: makeNetwork({name: 'Home', is_admin: state.isAdmin}), errors: []}),
}));

let deviceReply: Reply;
let history: AlertLog[];
let requests: Request[];

function serve(): void {
  requests = serveApi(({url, method}): Reply => {
    if (url === API_ROUTES.DEVICE_DETAIL('device-1')) {
      return deviceReply;
    }
    if (url === API_ROUTES.ALERT_LOGS_FOR_DEVICE('device-1')) {
      return {status: 200, content: history};
    }
    if (url === API_ROUTES.ALERT_SEND && method === 'POST') {
      return {status: 200, content: {alert_id: 'alert-9', status: 'SENT', delivery_status: []}};
    }
    return {status: 200, content: {}};
  });
}

const onClose = vi.fn();

function drawer(): ReactElement {
  return <DeviceDetailDrawer deviceId="device-1" onClose={onClose} />;
}

async function open(): Promise<{rerender: (ui: ReactElement) => void}> {
  const view = render(drawer());
  await screen.findByRole('heading', {name: /Pixel 8/});
  return view;
}

function historyCalls(): number {
  return requests.filter(request => request.url === API_ROUTES.ALERT_LOGS_FOR_DEVICE('device-1')).length;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.listed = [];
  state.revision = 0;
  state.isAdmin = true;
  state.remove = vi.fn(() => Promise.resolve());
  deviceReply = {status: 200, content: makeDevice()};
  history = [];
  serve();
});

describe('DeviceDetailDrawer facts', () => {
  it('shows what the device is, how it last reported, and its network', async () => {
    deviceReply = {status: 200, content: makeDevice({is_guest: true, battery_level: 42})};
    await open();

    const panel = screen.getByRole('dialog', {name: T.TITLE});
    expect(within(panel).getByText(DEVICE_STATUS_LABEL.ONLINE)).toBeInTheDocument();
    expect(within(panel).getByText('42%')).toBeInTheDocument();
    expect(within(panel).getByText('Android')).toBeInTheDocument();
    expect(within(panel).getByText(T.OWNER_GUEST)).toBeInTheDocument();
    expect(within(panel).getByText('Home')).toBeInTheDocument();
    expect(within(panel).getByText(COMMON_STRINGS.GUEST)).toBeInTheDocument();
  });

  it('prefers the listed copy, which status frames keep current', async () => {
    state.listed = [makeDevice({status: 'OFFLINE'})];
    await open();

    expect(screen.getByText(DEVICE_STATUS_LABEL.OFFLINE)).toBeInTheDocument();
  });
});

describe('DeviceDetailDrawer alert history', () => {
  it("shows this device's own outcome, not the alert's overall status", async () => {
    history = [
      makeAlert({
        alert_id: 'partial',
        status: 'SENT',
        target_devices: ['device-1', 'device-2'],
        deliveries: [
          {device_id: 'device-1', status: 'FAILED', error_code: 'ALERT_004', received_at: null},
          {device_id: 'device-2', status: 'SENT', error_code: null, received_at: null},
        ],
      }),
    ];
    await open();

    const list = await screen.findByRole('list', {name: T.HISTORY_TITLE});
    expect(within(list).getByText(DELIVERY_STATUS_LABEL.FAILED)).toBeInTheDocument();
    expect(within(list).getByText('(ALERT_004)')).toBeInTheDocument();
    expect(within(list).queryByText(DELIVERY_STATUS_LABEL.SENT)).toBeNull();
  });

  it('says "not recorded" for an alert older than per-device records', async () => {
    history = [makeAlert({deliveries: []})];
    await open();

    const list = await screen.findByRole('list', {name: T.HISTORY_TITLE});
    expect(within(list).getByText(ALERT_STRINGS.LEGACY_DELIVERY)).toBeInTheDocument();
  });

  it('says so when no alert targeted it', async () => {
    await open();

    expect(await screen.findByText(T.HISTORY_EMPTY)).toBeInTheDocument();
  });
});

describe('DeviceDetailDrawer actions', () => {
  it('alerts this device only, then reloads its history', async () => {
    await open();
    await waitFor(() => expect(historyCalls()).toBe(1));

    fireEvent.click(screen.getByRole('button', {name: COMMON_STRINGS.SEND_ALERT}));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', {name: ALERT_STRINGS.sendToCount(1)}));
    });

    const sent = requests.find(request => request.url === API_ROUTES.ALERT_SEND);
    expect(sent?.body).toEqual({device_ids: ['device-1']});
    await waitFor(() => expect(historyCalls()).toBe(2));
  });

  it('cannot alert a device on another network, and says why', async () => {
    deviceReply = {status: 200, content: makeDevice({status: 'UNKNOWN'})};
    await open();

    const send = screen.getByRole('button', {name: COMMON_STRINGS.SEND_ALERT});
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute('title', DASHBOARD_STRINGS.NOT_ALERTABLE_HINT);
  });

  it('still alerts an offline phone: the push reaches it asleep (FE-013)', async () => {
    deviceReply = {status: 200, content: makeDevice({status: 'OFFLINE'})};
    await open();

    expect(screen.getByRole('button', {name: COMMON_STRINGS.SEND_ALERT})).toBeEnabled();
  });

  it('draws Remove for a member not at all', async () => {
    state.isAdmin = false;
    await open();

    expect(screen.queryByRole('button', {name: COMMON_STRINGS.REMOVE})).toBeNull();
  });

  it('removes for the admin after confirming, and closes', async () => {
    await open();

    fireEvent.click(screen.getByRole('button', {name: COMMON_STRINGS.REMOVE}));
    const confirm = screen.getAllByRole('dialog').at(-1) as HTMLElement;
    await act(async () => {
      fireEvent.click(within(confirm).getByRole('button', {name: COMMON_STRINGS.REMOVE}));
    });

    expect(state.remove).toHaveBeenCalledWith('device-1');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('DeviceDetailDrawer once the device is gone (BE-027)', () => {
  it('says the device left and offers no action after a structural frame', async () => {
    const {rerender} = await open();

    deviceReply = {status: 403, errors: [{code: 'AUTH_004', message: 'Not your network'}]};
    state.revision += 1;
    rerender(drawer());

    expect(await screen.findByText(T.GONE)).toBeInTheDocument();
    expect(screen.queryByRole('button', {name: COMMON_STRINGS.SEND_ALERT})).toBeNull();
    // Gone is a state, not an error banner.
    expect(screen.queryByText(/Not your network/)).toBeNull();
  });

  it('opens straight to "gone" for a device already removed', async () => {
    deviceReply = {status: 404, errors: [{code: 'DEVICE_001', message: 'Device not found'}]};
    render(drawer());

    expect(await screen.findByText(T.GONE)).toBeInTheDocument();
  });

  it('shows any other failure as a banner with its code', async () => {
    deviceReply = {status: 500, errors: [{code: 'SYS_001', message: 'Internal error'}]};
    render(drawer());

    expect(await screen.findByText(/Internal error/)).toHaveTextContent('Internal error (SYS_001)');
  });
});

describe('DeviceDetailDrawer paging', () => {
  it('asks for the next page of the history', async () => {
    requests = serveApi(({url, params}): Reply => {
      if (url === API_ROUTES.DEVICE_DETAIL('device-1')) {
        return deviceReply;
      }
      const page = Number(params?.page);
      return {
        status: 200,
        content: [makeAlert({alert_id: `alert-page-${page}`})],
        pagination: {
          current_page: page,
          total_pages: 2,
          total_count: 11,
          page_size: 10,
          has_next: page < 2,
          has_prev: page > 1,
        },
      };
    });
    await open();

    fireEvent.click(await screen.findByRole('button', {name: COMMON_STRINGS.NEXT}));

    expect(await screen.findByText(COMMON_STRINGS.pageOf(2, 2))).toBeInTheDocument();
    expect(requests.at(-1)?.params?.page).toBe(2);
  });
});
