/** Devices the mobile app discovered on the WiFi. Read-only: a browser cannot scan. */

import {useCallback, useEffect, useState} from 'react';

import {useOnReturn} from '@/hooks/useOnReturn';
import * as deviceService from '@/services/device.service';
import type {ApiError} from '@/types/api';
import type {DiscoveredDevice} from '@/types/models';
import {toDisplayErrors} from '@/utils/api-client';

interface DiscoveredState {
  discovered: DiscoveredDevice[];
  loading: boolean;
  loaded: boolean;
  errors: ApiError[];
  /** Drop one row. It returns if a later scan sees the device again. */
  ignore: (discoveredId: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useDiscovered(): DiscoveredState {
  const [discovered, setDiscovered] = useState<DiscoveredDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<ApiError[]>([]);

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      setDiscovered(await deviceService.listDiscovered());
      setErrors([]);
    } catch (error) {
      setErrors(toDisplayErrors(error));
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, []);

  const ignore = useCallback(async (discoveredId: string): Promise<void> => {
    // Optimistic; refetched if the server refuses.
    setDiscovered(current =>
      current.filter(item => item.discovered_id !== discoveredId),
    );
    try {
      await deviceService.ignoreDiscovered(discoveredId);
    } catch (error) {
      setErrors(toDisplayErrors(error));
      setDiscovered(await deviceService.listDiscovered());
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A phone may have scanned while this tab was in the background (FE-005).
  useOnReturn(() => void refresh());

  return {discovered, loading, loaded, errors, ignore, refresh};
}
