/**
 * The send-alert modal: refuses a hand-picked selection the server would 422
 * on, turns "Select all" past the limit into a whole-network alert, and never
 * turns an empty selection into one.
 */

import {act, fireEvent, render, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {SendAlertDialog} from '@/components/SendAlertDialog';
import type {Request} from '@/test/api';
import {serveApi} from '@/test/api';
import type {Device} from '@/types/models';
import {ALERT_STRINGS, DELIVERY_STATUS_LABEL} from '@/constants/strings';
import {API_ROUTES, MAX_ALERT_TARGETS} from '@/utils/constants';

const WHOLE_NETWORK = ALERT_STRINGS.SEND_TO_NETWORK;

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

/** No `initialSelection` opens it for the whole network, as the "Send to all" buttons do. */
function renderDialog(list: Device[], initialSelection?: string[]): void {
  render(
    <SendAlertDialog
      devices={list}
      initialSelection={initialSelection}
      onClose={vi.fn()}
    />,
  );
}

let requests: Request[];

beforeEach(() => {
  requests = serveApi(() => ({
    status: 200,
    content: {alert_id: 'alert-0001', status: 'SENT', delivery_status: []},
  }));
});

async function send(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', {name}));
  });
}

function sentIds(): unknown {
  const sent = requests.find(request => request.url === API_ROUTES.ALERT_SEND);
  return (sent?.body as {device_ids: unknown} | undefined)?.device_ids;
}

describe('SendAlertDialog target limit', () => {
  it('disables sending and explains when a hand-picked selection is over the limit', () => {
    renderDialog(devices(MAX_ALERT_TARGETS + 2), ['device-0']);

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL));
    // Unticking one turns "all" into a hand-picked list of limit + 1.
    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 0')));

    expect(
      screen.getByRole('button', {name: `Send to ${MAX_ALERT_TARGETS + 1}`}),
    ).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/at most 100 devices/);
    // Points at the way out that works: clearing the selection now disables Send.
    expect(screen.getByRole('alert')).toHaveTextContent(
      ALERT_STRINGS.tooManyTargets(MAX_ALERT_TARGETS),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/use Select all to alert every device/);
    expect(screen.getByRole('alert')).not.toHaveTextContent(/clear the selection/);
  });

  it('opened for the whole network, says so and sends no ids, past the limit too', async () => {
    renderDialog(devices(MAX_ALERT_TARGETS + 1));

    expect(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL)).toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent(/whole network/);
    expect(screen.queryByRole('alert')).toBeNull();

    await send(WHOLE_NETWORK);

    expect(sentIds()).toEqual([]);
  });

  it('sends "Select all" past the limit as the whole network, with no ids', async () => {
    renderDialog(devices(MAX_ALERT_TARGETS + 1), ['device-0']);

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL));

    expect(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL)).toBeChecked();
    expect(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 7'))).toBeChecked();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(/whole network/);

    await send(WHOLE_NETWORK);

    expect(sentIds()).toEqual([]);
  });

  it('clears a whole-network selection when "Select all" is clicked again', () => {
    renderDialog(devices(MAX_ALERT_TARGETS + 1), ['device-0']);

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL));
    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL));

    expect(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL)).not.toBeChecked();
    expect(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 7'))).not.toBeChecked();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('turns back into the whole network when the one unticked device is ticked again', async () => {
    renderDialog(devices(MAX_ALERT_TARGETS + 1));

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 3')));
    expect(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL)).not.toBeChecked();

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 3')));

    expect(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL)).toBeChecked();
    expect(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 3'))).toBeChecked();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(/whole network/);
    expect(screen.getByRole('button', {name: WHOLE_NETWORK})).toBeEnabled();

    await send(WHOLE_NETWORK);

    expect(sentIds()).toEqual([]);
  });

  it('keeps a hand-picked list within the limit when every device is ticked one by one', () => {
    renderDialog(devices(3), ['device-0', 'device-1']);

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 2')));

    expect(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL)).toBeChecked();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', {name: ALERT_STRINGS.sendToCount(3)})).toBeEnabled();
  });

  it('allows a selection at the limit', () => {
    renderDialog(devices(MAX_ALERT_TARGETS), ['device-0']);

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL));

    expect(
      screen.getByRole('button', {name: `Send to ${MAX_ALERT_TARGETS}`}),
    ).toBeEnabled();
  });

  it('still names every device when "Select all" is within the limit', async () => {
    renderDialog(devices(3), ['device-0']);

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL));
    await send(ALERT_STRINGS.sendToCount(3));

    expect(sentIds()).toEqual(['device-0', 'device-1', 'device-2']);
  });
});

describe('SendAlertDialog empty selection', () => {
  it('disables Send once every tick of a whole-network dialog is cleared', () => {
    renderDialog(devices(3));

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL));

    expect(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 0'))).not.toBeChecked();
    expect(screen.queryByRole('button', {name: WHOLE_NETWORK})).toBeNull();
    expect(screen.getByRole('button', {name: ALERT_STRINGS.sendToCount(0)})).toBeDisabled();
  });

  it('disables Send when the last hand-picked device is unticked', () => {
    renderDialog(devices(3), ['device-1']);

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 1')));

    expect(screen.getByRole('button', {name: ALERT_STRINGS.sendToCount(0)})).toBeDisabled();
  });

  it('enables Send again once a device is ticked', async () => {
    renderDialog(devices(3));
    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL));

    fireEvent.click(screen.getByLabelText(ALERT_STRINGS.alertDevice('Phone 2')));
    await send(ALERT_STRINGS.sendToCount(1));

    expect(sentIds()).toEqual(['device-2']);
  });
});

describe('SendAlertDialog devices that stop being alertable', () => {
  function dialog(list: Device[]): ReactElement {
    return (
      <SendAlertDialog
        devices={list}
        initialSelection={['device-0', 'device-1']}
        onClose={vi.fn()}
      />
    );
  }

  function withUnknown(list: Device[], ...ids: string[]): Device[] {
    return list.map(device =>
      ids.includes(device.device_id) ? {...device, status: 'UNKNOWN' as const} : device,
    );
  }

  it('drops a ticked device that turned UNKNOWN from the targets', async () => {
    const list = devices(3);
    const {rerender} = render(dialog(list));
    expect(screen.getByRole('button', {name: ALERT_STRINGS.sendToCount(2)})).toBeEnabled();

    rerender(dialog(withUnknown(list, 'device-1')));
    await send(ALERT_STRINGS.sendToCount(1));

    expect(sentIds()).toEqual(['device-0']);
  });

  it('disables Send when every ticked device turned UNKNOWN', () => {
    const list = devices(3);
    const {rerender} = render(dialog(list));

    rerender(dialog(withUnknown(list, 'device-0', 'device-1')));

    expect(screen.getByRole('button', {name: ALERT_STRINGS.sendToCount(0)})).toBeDisabled();
  });

  it('counts "Select all" against the devices still alertable', () => {
    const list = devices(3);
    const {rerender} = render(dialog(list));

    rerender(dialog(withUnknown(list, 'device-2')));

    expect(screen.getByLabelText(ALERT_STRINGS.SELECT_ALL_LABEL)).toBeChecked();
  });
});

describe('SendAlertDialog controls', () => {
  it('draws no custom message field, which the API cannot carry (FEAT-010)', () => {
    renderDialog(devices(2));

    expect(screen.queryByLabelText(/custom message/i)).toBeNull();
    expect(screen.queryByText(/not available yet/i)).toBeNull();
  });

  it('labels Sound and Vibration as the sender’s own devices, not the target (FEAT-006)', () => {
    renderDialog(devices(2));

    expect(screen.getByLabelText(ALERT_STRINGS.SOUND_LABEL)).toBeInTheDocument();
    expect(screen.getByLabelText(ALERT_STRINGS.VIBRATION_LABEL)).toBeInTheDocument();
    expect(screen.queryByLabelText(/target device/i)).toBeNull();
  });

  it('explains an empty list by network, not by heartbeat (FE-013)', () => {
    renderDialog(devices(1).map(device => ({...device, status: 'UNKNOWN' as const})));

    expect(screen.getByText(/different WiFi network/)).toBeInTheDocument();
    expect(screen.queryByText(/heartbeat/)).toBeNull();
  });
});

describe('SendAlertDialog result', () => {
  /** `status` undefined answers as an API older than FEAT-005, which omits it. */
  function answer(
    status: string | undefined,
    delivery: {status: string; error_code: string | null}[],
  ): void {
    serveApi(() => ({
      status: 200,
      content: {
        alert_id: 'alert-0001',
        ...(status === undefined ? {} : {status}),
        delivery_status: delivery.map((entry, index) => ({
          device_id: `device-${index}`,
          device_name: `Phone ${index}`,
          ...entry,
        })),
      },
    }));
  }

  it('says a suppressed target had notifications off, not that it failed', async () => {
    answer('SENT', [
      {status: 'SENT', error_code: null},
      {status: 'SUPPRESSED', error_code: 'ALERT_006'},
    ]);
    renderDialog(devices(2));

    await send(WHOLE_NETWORK);

    expect(screen.getByRole('dialog', {name: ALERT_STRINGS.RESULT_SENT})).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      /1 device has notifications turned off by its owner/,
    );
    expect(screen.getByText(DELIVERY_STATUS_LABEL.SUPPRESSED)).toBeInTheDocument();
  });

  it('titles an alert whose every target was suppressed by that, not as undeliverable', async () => {
    answer('FAILED', [
      {status: 'SUPPRESSED', error_code: 'ALERT_006'},
      {status: 'SUPPRESSED', error_code: 'ALERT_006'},
    ]);
    renderDialog(devices(2));

    await send(WHOLE_NETWORK);

    expect(screen.getByRole('dialog', {name: ALERT_STRINGS.RESULT_ALL_SUPPRESSED})).toBeInTheDocument();
  });

  it('titles a real failure as undeliverable', async () => {
    answer('FAILED', [{status: 'FAILED', error_code: 'ALERT_004'}]);
    renderDialog(devices(1));

    await send(WHOLE_NETWORK);

    expect(
      screen.getByRole('dialog', {name: ALERT_STRINGS.RESULT_FAILED}),
    ).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('works out a failure from the targets when an older API sends no status', async () => {
    answer(undefined, [
      {status: 'FAILED', error_code: 'ALERT_004'},
      {status: 'FAILED', error_code: 'ALERT_004'},
    ]);
    renderDialog(devices(2));

    await send(WHOLE_NETWORK);

    expect(
      screen.getByRole('dialog', {name: ALERT_STRINGS.RESULT_FAILED}),
    ).toBeInTheDocument();
  });

  it('works out a success from the targets when an older API sends no status', async () => {
    answer(undefined, [
      {status: 'SENT', error_code: null},
      {status: 'FAILED', error_code: 'ALERT_004'},
    ]);
    renderDialog(devices(2));

    await send(WHOLE_NETWORK);

    expect(screen.getByRole('dialog', {name: ALERT_STRINGS.RESULT_SENT})).toBeInTheDocument();
  });
});
