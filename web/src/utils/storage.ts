/**
 * Browser storage, wrapped. `localStorage` can throw (private mode, blocked
 * site data), so every access is guarded and falls back to memory.
 */

const memory = new Map<string, string>();

/** Probed once with a real write, because the API can exist and still throw. */
const persistent: boolean = ((): boolean => {
  try {
    const probe = '__bmd_probe__';
    window.localStorage.setItem(probe, probe);
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
})();

export function getItem(key: string): string | null {
  if (!persistent) {
    return memory.get(key) ?? null;
  }
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function setItem(key: string, value: string): void {
  if (!persistent) {
    memory.set(key, value);
    return;
  }
  try {
    window.localStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
}

export function removeItem(key: string): void {
  memory.delete(key);
  if (!persistent) {
    return;
  }
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Already unreachable.
  }
}

/** A malformed value is treated as absent and removed. */
export function getJson<T>(key: string): T | null {
  const raw = getItem(key);
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    removeItem(key);
    return null;
  }
}

export function setJson(key: string, value: unknown): void {
  setItem(key, JSON.stringify(value));
}
