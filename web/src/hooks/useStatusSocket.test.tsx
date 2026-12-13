/**
 * The status socket reconnects after an ordinary close, but not after the
 * server evicted it for a newer socket of the same session (BE-030,
 * WS_SUPERSEDED): two tabs would otherwise evict each other forever.
 */

import {act, renderHook, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {useStatusSocket} from '@/hooks/useStatusSocket';
import {STORAGE_KEYS, WS_RECONNECT_MIN_MS, WS_SUPERSEDED} from '@/utils/constants';
import {removeItem, setItem} from '@/utils/storage';

const sockets: FakeSocket[] = [];

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: {code: number}) => void) | null = null;
  constructor() {
    sockets.push(this);
  }
  send(): void {}
  close(): void {}
}

/** The delays of the timers set while `close` ran: a reconnect is one of the backoff floor. */
let timers: {mock: {calls: unknown[][]}};

/**
 * Closes `socket` with `code`, as the server would, and says whether that
 * scheduled a reconnect (only timers set by the close itself are counted).
 */
function close(socket: FakeSocket | undefined, code: number): boolean {
  const before = timers.mock.calls.length;
  act(() => socket?.onclose?.({code}));
  return timers.mock.calls.slice(before).some(call => call[1] === WS_RECONNECT_MIN_MS);
}

/** Opens, then closes, the latest socket; true when a reconnect was scheduled. */
async function openThenClose(code: number): Promise<boolean> {
  await waitFor(() => expect(sockets.length).toBeGreaterThan(0));
  const socket = sockets.at(-1);
  act(() => socket?.onopen?.());
  return close(socket, code);
}

beforeEach(() => {
  sockets.length = 0;
  vi.stubGlobal('WebSocket', FakeSocket);
  setItem(STORAGE_KEYS.AUTH_TOKEN, 'jwt');
  timers = vi.spyOn(window, 'setTimeout');
});

afterEach(() => {
  removeItem(STORAGE_KEYS.AUTH_TOKEN);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useStatusSocket', () => {
  it('schedules a reconnect after an ordinary close', async () => {
    const {result} = renderHook(() => useStatusSocket(true, vi.fn()));

    const retried = await openThenClose(1006);

    expect(result.current.live).toBe(false);
    expect(result.current.superseded).toBe(false);
    expect(retried).toBe(true);
  });

  it('does not reconnect when superseded, and says so', async () => {
    const {result} = renderHook(() => useStatusSocket(true, vi.fn()));

    const retried = await openThenClose(WS_SUPERSEDED);

    expect(result.current.live).toBe(false);
    expect(result.current.superseded).toBe(true);
    expect(retried).toBe(false);
    expect(sockets).toHaveLength(1);
  });

  it('reconnects once on request, clearing the superseded state', async () => {
    const {result} = renderHook(() => useStatusSocket(true, vi.fn()));
    await openThenClose(WS_SUPERSEDED);

    act(() => result.current.reconnect());

    await waitFor(() => expect(sockets).toHaveLength(2));
    expect(result.current.superseded).toBe(false);
    act(() => sockets[1]?.onopen?.());
    expect(result.current.live).toBe(true);

    // Superseded again: still no automatic retry.
    expect(close(sockets[1], WS_SUPERSEDED)).toBe(false);
    expect(result.current.superseded).toBe(true);
  });
});
