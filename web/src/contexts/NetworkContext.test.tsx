/** The network record: loaded once, reloaded on structural frames (BE-027) and on return. */

import {act, render, screen, waitFor} from '@testing-library/react';
import type {ReactElement} from 'react';
import {beforeEach, describe, expect, it, vi} from 'vitest';

import {NetworkProvider, isNoNetwork, useNetwork} from '@/contexts/NetworkContext';
import {serveApi} from '@/test/api';
import type {Reply} from '@/test/api';
import {makeNetwork} from '@/test/fixtures';
import {API_ROUTES} from '@/utils/constants';
import {networkLabel} from '@/utils/network';

const devices = vi.hoisted(() => ({revision: 0}));
vi.mock('@/contexts/DeviceContext', () => ({useDevices: () => ({revision: devices.revision})}));

let reply: Reply;
let gets = 0;

function Probe(): ReactElement {
  const {network, errors} = useNetwork();
  return (
    <p data-testid="probe">
      {networkLabel(network)}|{network?.is_admin === true ? 'admin' : 'member'}|
      {errors.map(error => error.code).join(',')}
    </p>
  );
}

function probe(): string {
  return screen.getByTestId('probe').textContent ?? '';
}

function renderProvider(): {bump: () => void} {
  const view = render(
    <NetworkProvider>
      <Probe />
    </NetworkProvider>,
  );
  return {
    bump: () => {
      devices.revision += 1;
      view.rerender(
        <NetworkProvider>
          <Probe />
        </NetworkProvider>,
      );
    },
  };
}

beforeEach(() => {
  devices.revision = 0;
  gets = 0;
  reply = {status: 200, content: makeNetwork()};
  serveApi(({url}): Reply => {
    if (url === API_ROUTES.NETWORK_CURRENT) {
      gets += 1;
    }
    return reply;
  });
});

describe('NetworkProvider', () => {
  it('loads the record once on mount', async () => {
    renderProvider();

    await waitFor(() => expect(probe()).toBe('Home|admin|'));
    expect(gets).toBe(1);
  });

  it('reloads when a structural frame arrives, so a removed member stops being shown the network (BE-027)', async () => {
    const {bump} = renderProvider();
    await waitFor(() => expect(probe()).toBe('Home|admin|'));

    reply = {status: 404, errors: [{code: 'NETWORK_002', message: 'No network'}]};
    bump();

    await waitFor(() => expect(probe()).toBe('—|member|'));
    expect(gets).toBe(2);
  });

  it('reports any other failure and keeps the last record', async () => {
    const {bump} = renderProvider();
    await waitFor(() => expect(probe()).toBe('Home|admin|'));

    reply = {status: 500, errors: [{code: 'SYS_001', message: 'Internal error'}]};
    bump();

    await waitFor(() => expect(probe()).toBe('Home|admin|SYS_001'));
  });

  it('reloads when the tab comes back into view', async () => {
    renderProvider();
    await waitFor(() => expect(gets).toBe(1));

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(gets).toBe(2));
  });

  it('reloads once when focus and visibilitychange fire together', async () => {
    renderProvider();
    await waitFor(() => expect(gets).toBe(1));

    act(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => expect(gets).toBe(2));
    // Give a second, uncoalesced reload the chance to show itself.
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(gets).toBe(2);
  });

  it('reports a NETWORK_* code other than NETWORK_002 instead of showing no network', async () => {
    const {bump} = renderProvider();
    await waitFor(() => expect(probe()).toBe('Home|admin|'));

    reply = {status: 404, errors: [{code: 'NETWORK_001', message: 'Member not found'}]};
    bump();

    await waitFor(() => expect(probe()).toBe('Home|admin|NETWORK_001'));
  });
});

describe('isNoNetwork', () => {
  it('is true only when every error is NETWORK_002', () => {
    expect(isNoNetwork([{code: 'NETWORK_002', message: ''}])).toBe(true);
    expect(isNoNetwork([{code: 'NETWORK_001', message: ''}])).toBe(false);
    expect(isNoNetwork([{code: 'NETWORK_003', message: ''}])).toBe(false);
    expect(isNoNetwork([{code: 'NETWORK_002', message: ''}, {code: 'SYS_001', message: ''}])).toBe(
      false,
    );
    expect(isNoNetwork([])).toBe(false);
  });
});
