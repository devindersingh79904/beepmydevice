/** The shared device list: whole, de-duplicated and live (FE-003, FE-004, FE-005). */

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import type {ReactElement} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {ErrorBanner} from '@/components/primitives';
import {DeviceProvider, useDevices} from '@/contexts/DeviceContext';
import type {Device, DeviceStatusFrame} from '@/types/models';
import {API_ROUTES, STORAGE_KEYS, WS_EVENTS} from '@/utils/constants';
import {removeItem, setItem} from '@/utils/storage';
import {serveApi} from '@/test/api';
import type {Reply} from '@/test/api';

// One session object, as AuthContext keeps: a new one each render would rerun
// the provider's fetch effect on every render, forever.
vi.mock('@/contexts/AuthContext', () => {
  const session = {user_id: 'user-1', email: 'me@example.com'};
  return {useAuth: () => ({session})};
});

function device(id: string, overrides: Partial<Device> = {}): Device {
  return {
    device_id: id,
    device_name: id,
    device_type: 'android',
    device_os_version: '14',
    battery_level: 50,
    status: 'ONLINE',
    last_heartbeat: null,
    created_at: '2026-12-05T12:00:00Z',
    is_guest: false,
    ...overrides,
  };
}

const listRequests: string[] = [];

/** A list endpoint answering whatever `current` returns at the time; others answer empty. */
function serveList(current: () => Device[]): void {
  serveApi(({url}): Reply => {
    if (url !== API_ROUTES.DEVICE_LIST) {
      return {status: 200, content: []};
    }
    listRequests.push(url);
    return {status: 200, content: current()};
  });
}

/** Sockets the provider opened, to push frames through. */
const sockets: {onopen: (() => void) | null; onmessage: ((event: {data: string}) => void) | null}[] = [];

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: {data: string}) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    sockets.push(this);
  }
  send(): void {}
  close(): void {}
}

function emit(frame: Partial<DeviceStatusFrame> & {type: DeviceStatusFrame['type']}): void {
  const socket = sockets.at(-1);
  expect(socket).toBeDefined();
  act(() => {
    socket?.onmessage?.({
      data: JSON.stringify({
        device_id: null,
        status: null,
        battery: null,
        timestamp: '2026-12-05T12:00:00Z',
        ...frame,
      }),
    });
  });
}

function Names(): ReactElement {
  const {devices} = useDevices();
  return <p data-testid="names">{devices.map(item => `${item.device_id}:${item.status}`).join(',')}</p>;
}

/** The provider's errors in a banner that, like a page's, cannot clear them. */
function Errors(): ReactElement {
  const {errors, refresh} = useDevices();
  return (
    <>
      <ErrorBanner errors={errors} />
      <button type="button" onClick={() => void refresh()}>
        Refresh
      </button>
    </>
  );
}

function names(): string {
  return screen.getByTestId('names').textContent ?? '';
}

beforeEach(() => {
  sockets.length = 0;
  listRequests.length = 0;
  vi.stubGlobal('WebSocket', FakeSocket);
  setItem(STORAGE_KEYS.AUTH_TOKEN, 'jwt');
});

afterEach(() => {
  removeItem(STORAGE_KEYS.AUTH_TOKEN);
  vi.unstubAllGlobals();
});

describe('DeviceProvider', () => {
  it('patches a status frame in place without refetching', async () => {
    serveList(() => [device('a', {status: 'OFFLINE'})]);
    render(
      <DeviceProvider>
        <Names />
      </DeviceProvider>,
    );
    await waitFor(() => expect(names()).toBe('a:OFFLINE'));
    const fetched = listRequests.length;

    emit({type: WS_EVENTS.DEVICE_STATUS, device_id: 'a', status: 'ONLINE', battery: 90});

    expect(names()).toBe('a:ONLINE');
    expect(listRequests.length).toBe(fetched);
  });

  it('refetches on a registration and lists the newcomer once (FE-005)', async () => {
    let current: Device[] = [device('a')];
    serveList(() => current);
    render(
      <DeviceProvider>
        <Names />
      </DeviceProvider>,
    );
    await waitFor(() => expect(names()).toBe('a:ONLINE'));

    current = [device('a'), device('b')];
    emit({type: WS_EVENTS.DEVICE_ADDED, device_id: 'b'});
    // Its first heartbeat, before the refetch lands, must not add it twice.
    emit({type: WS_EVENTS.DEVICE_STATUS, device_id: 'b', status: 'ONLINE'});

    await waitFor(() => expect(names()).toBe('a:ONLINE,b:ONLINE'));
  });

  it('refetches when the server confirms the subscription and on return to the tab', async () => {
    let current: Device[] = [device('a')];
    serveList(() => current);
    render(
      <DeviceProvider>
        <Names />
      </DeviceProvider>,
    );
    await waitFor(() => expect(names()).toBe('a:ONLINE'));

    current = [];
    emit({type: WS_EVENTS.SUBSCRIBED});
    await waitFor(() => expect(names()).toBe(''));

    current = [device('c')];
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(names()).toBe('c:ONLINE'));
  });

  it('shows a failure again when the next refresh fails the same way', async () => {
    serveApi(({url}): Reply => {
      if (url === API_ROUTES.DEVICE_LIST) {
        listRequests.push(url);
      }
      return {status: 500, errors: [{code: 'SYS_001', message: 'Internal error'}]};
    });
    render(
      <DeviceProvider>
        <Errors />
      </DeviceProvider>,
    );
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Internal error'));
    fireEvent.click(screen.getByRole('button', {name: 'Dismiss'}));
    expect(screen.queryByRole('alert')).toBeNull();
    const fetched = listRequests.length;

    fireEvent.click(screen.getByRole('button', {name: 'Refresh'}));

    await waitFor(() => expect(listRequests.length).toBeGreaterThan(fetched));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Internal error'));
  });
});
