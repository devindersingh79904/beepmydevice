/**
 * One session refresh at a time across every dashboard tab (R-007).
 *
 * Tabs share their tokens through localStorage, and a refresh token is single
 * use: the server treats a second use as theft and revokes the session. Two
 * tabs refreshing together would therefore sign both out. Each refresh runs
 * inside an exclusive lock that every tab of this origin shares; whoever waits
 * re-reads storage once it holds the lock and, finding the token already
 * rotated, uses the new one rather than spending the old one again.
 *
 * The lock is the Web Locks API where the page can use it. Every current
 * browser implements it, but only in a secure context: over HTTPS, or on
 * localhost. A dashboard served over plain HTTP from any other host has no
 * `navigator.locks`, so serve it over HTTPS (docs/DEPLOYMENT.md). Otherwise a
 * lease in localStorage stands in: best effort, since two
 * tabs could take it in the same instant, but it serializes the common case of
 * one tab's timer firing while another's request is in flight. A waiter wakes
 * on the `storage` event that releasing the lease fires in other tabs, and
 * polls besides, so a tab that died holding the lease delays the others by at
 * most the lease's lifetime.
 */

import {
  API_TIMEOUT_MS,
  REFRESH_LEASE_POLL_MS,
  REFRESH_LOCK_NAME,
  STORAGE_KEYS,
} from './constants';
import {uuid} from './correlation';
import {getJson, removeItem, setJson} from './storage';

/** Outlives one refresh request, so a live holder is never overtaken. */
export const REFRESH_LEASE_MS = API_TIMEOUT_MS * 2;

interface Lease {
  holder: string;
  /** Epoch milliseconds after which the lease is abandoned. */
  expires: number;
}

/** Identifies this tab's leases. Per tab, unlike the stored correlation ID. */
const tabId: string = uuid();

function webLocks(): LockManager | null {
  return typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks !== undefined
    ? navigator.locks
    : null;
}

function leaseHeldByAnother(now: number): boolean {
  const lease = getJson<Lease>(STORAGE_KEYS.REFRESH_LEASE);
  return lease !== null && lease.holder !== tabId && lease.expires > now;
}

/** Resolves on the next change to the lease from another tab, or after one poll interval. */
function leaseChangeOrPoll(): Promise<void> {
  return new Promise(resolve => {
    const done = (): void => {
      window.clearTimeout(timer);
      window.removeEventListener('storage', onStorage);
      resolve();
    };
    const onStorage = (event: StorageEvent): void => {
      if (event.key === STORAGE_KEYS.REFRESH_LEASE || event.key === null) {
        done();
      }
    };
    const timer = window.setTimeout(done, REFRESH_LEASE_POLL_MS);
    window.addEventListener('storage', onStorage);
  });
}

/** This tab's own queue for the lease, which only tells tabs apart. */
let tabQueue: Promise<void> = Promise.resolve();

function inTabOrder<T>(task: () => Promise<T>): Promise<T> {
  const run = tabQueue.then(task);
  tabQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function withStorageLease<T>(task: () => Promise<T>): Promise<T> {
  // Bounded: an abandoned lease expires, so this ends within REFRESH_LEASE_MS.
  while (leaseHeldByAnother(Date.now())) {
    await leaseChangeOrPoll();
  }
  setJson(STORAGE_KEYS.REFRESH_LEASE, {holder: tabId, expires: Date.now() + REFRESH_LEASE_MS});
  try {
    return await task();
  } finally {
    // Only our own lease: an expired one may since have passed to another tab.
    if (getJson<Lease>(STORAGE_KEYS.REFRESH_LEASE)?.holder === tabId) {
      removeItem(STORAGE_KEYS.REFRESH_LEASE);
    }
  }
}

/**
 * Runs `task` while no other tab of this origin runs one. `task` must re-read
 * the tokens from storage: they may have changed while it waited.
 */
export async function withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  if (locks !== null) {
    // `request` resolves with whatever the callback's promise resolves with.
    return await locks.request(REFRESH_LOCK_NAME, {mode: 'exclusive'}, task);
  }
  return inTabOrder(() => withStorageLease(task));
}
