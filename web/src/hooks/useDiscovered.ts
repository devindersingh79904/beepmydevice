/** Devices the mobile app discovered on the WiFi. Read-only: a browser cannot scan. */

import {useCallback, useEffect, useRef, useState} from 'react';

import {useOnReturn} from '@/hooks/useOnReturn';
import * as deviceService from '@/services/device.service';
import type {ApiError} from '@/types/api';
import type {DiscoveredDevice} from '@/types/models';
import {toVisibleErrors} from '@/utils/api-client';

interface DiscoveredState {
  discovered: DiscoveredDevice[];
  loading: boolean;
  loaded: boolean;
  errors: ApiError[];
  /** Drop one row. It returns if a later scan sees the device again. */
  ignore: (discoveredId: string) => Promise<void>;
  refresh: () => Promise<void>;
}

/**
 * `current` with `row` back where it stood in `before`: ahead of the first row
 * that followed it then. Every other row stays as it is now, so a concurrent
 * ignore that succeeded is not undone.
 */
function putBack(
  current: DiscoveredDevice[],
  before: DiscoveredDevice[],
  row: DiscoveredDevice,
): DiscoveredDevice[] {
  if (current.some(item => item.discovered_id === row.discovered_id)) {
    return current;
  }
  const followers = new Set(
    before.slice(before.indexOf(row) + 1).map(item => item.discovered_id),
  );
  const at = current.findIndex(item => followers.has(item.discovered_id));
  return at === -1 ? [...current, row] : [...current.slice(0, at), row, ...current.slice(at)];
}

export function useDiscovered(): DiscoveredState {
  const [discovered, setDiscovered] = useState<DiscoveredDevice[]>([]);
  // Mirrors `discovered` so `ignore` can read the list it is about to change.
  const discoveredRef = useRef<DiscoveredDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<ApiError[]>([]);

  const show = useCallback((next: DiscoveredDevice[]): void => {
    discoveredRef.current = next;
    setDiscovered(next);
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    // Emptied first, so the same failure again is a new banner, not one still closed.
    setErrors([]);
    try {
      show(await deviceService.listDiscovered());
    } catch (error) {
      setErrors(toVisibleErrors(error));
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, [show]);

  const ignore = useCallback(async (discoveredId: string): Promise<void> => {
    // Optimistic; refetched if the server refuses, and only this row put back if that fails too.
    const before = discoveredRef.current;
    const removed = before.find(item => item.discovered_id === discoveredId);
    setErrors([]);
    show(before.filter(item => item.discovered_id !== discoveredId));
    try {
      await deviceService.ignoreDiscovered(discoveredId);
    } catch (error) {
      setErrors(toVisibleErrors(error));
      // Callers fire and forget, so a failed refetch must not reject: it is shown instead.
      try {
        show(await deviceService.listDiscovered());
      } catch (refetchError) {
        if (removed !== undefined) {
          show(putBack(discoveredRef.current, before, removed));
        }
        setErrors([...toVisibleErrors(error), ...toVisibleErrors(refetchError)]);
      }
    }
  }, [show]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A phone may have scanned while this tab was in the background (FE-005).
  useOnReturn(() => void refresh());

  return {discovered, loading, loaded, errors, ignore, refresh};
}
