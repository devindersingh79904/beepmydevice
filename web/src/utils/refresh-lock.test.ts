/** R-007: one refresh at a time across tabs, through Web Locks or the storage lease. */

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {REFRESH_LOCK_NAME, STORAGE_KEYS} from './constants';
import {REFRESH_LEASE_MS, withRefreshLock} from './refresh-lock';
import {getItem, setJson} from './storage';

function deferred(): {promise: Promise<void>; resolve: () => void} {
  let resolve = (): void => undefined;
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return {promise, resolve};
}

describe('withRefreshLock without Web Locks (storage lease)', () => {
  beforeEach(() => window.localStorage.clear());

  it('runs one task at a time within a tab', async () => {
    const order: string[] = [];
    const gate = deferred();

    const first = withRefreshLock(async () => {
      order.push('first:start');
      await gate.promise;
      order.push('first:end');
    });
    const second = withRefreshLock(async () => {
      order.push('second');
    });

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(order).toEqual(['first:start']);

    gate.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(['first:start', 'first:end', 'second']);
  });

  it('waits for another tab to release its lease, waking on the storage event', async () => {
    setJson(STORAGE_KEYS.REFRESH_LEASE, {holder: 'other-tab', expires: Date.now() + REFRESH_LEASE_MS});
    const task = vi.fn(async () => 'done');

    const running = withRefreshLock(task);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(task).not.toHaveBeenCalled();

    window.localStorage.removeItem(STORAGE_KEYS.REFRESH_LEASE);
    window.dispatchEvent(new StorageEvent('storage', {key: STORAGE_KEYS.REFRESH_LEASE}));

    await expect(running).resolves.toBe('done');
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('takes over a lease its holder abandoned', async () => {
    setJson(STORAGE_KEYS.REFRESH_LEASE, {holder: 'dead-tab', expires: Date.now() - 1});

    await expect(withRefreshLock(async () => 'mine')).resolves.toBe('mine');
  });

  it('releases the lease when the task throws', async () => {
    await expect(
      withRefreshLock(async () => {
        throw new Error('refresh blew up');
      }),
    ).rejects.toThrow('refresh blew up');

    expect(getItem(STORAGE_KEYS.REFRESH_LEASE)).toBeNull();
  });
});

describe('withRefreshLock with Web Locks', () => {
  const request = vi.fn(
    async (_name: string, _options: LockOptions, callback: () => Promise<unknown>) => callback(),
  );

  beforeEach(() => {
    Object.defineProperty(navigator, 'locks', {value: {request}, configurable: true});
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'locks');
    request.mockClear();
  });

  it('takes the shared exclusive lock and returns the task result', async () => {
    await expect(withRefreshLock(async () => 42)).resolves.toBe(42);

    expect(request).toHaveBeenCalledWith(
      REFRESH_LOCK_NAME,
      {mode: 'exclusive'},
      expect.any(Function),
    );
    expect(getItem(STORAGE_KEYS.REFRESH_LEASE)).toBeNull();
  });
});
