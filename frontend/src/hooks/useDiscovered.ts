/**
 * What a scan found on this WiFi (FEAT-007): TVs, printers, speakers. These
 * are `DiscoveredDevice`s, not `Device`s -- no app, no push token, never
 * alertable. Listing and ignoring are for the network's admin. Mirrors
 * web/src/hooks/useDiscovered.ts, with errors going to this app's banner.
 */

import {useCallback, useEffect, useRef, useState} from 'react';

import * as deviceService from '@services/device';
import type {DiscoveredDevice} from '@/types/device';
import {getLogger} from '@utils/logger';

import {useReportApiErrors} from './useErrors';

const logger = getLogger('use-discovered');

export interface UseDiscoveredResult {
  discovered: DiscoveredDevice[];
  isLoading: boolean;
  isRefreshing: boolean;
  refresh: () => Promise<void>;
  /** Drop one row. It returns if a later scan sees the device again. */
  ignore: (discoveredId: string) => Promise<void>;
}

export function useDiscovered(): UseDiscoveredResult {
  const report = useReportApiErrors();
  const [discovered, setDiscovered] = useState<DiscoveredDevice[]>([]);
  const [isLoading, setLoading] = useState(true);
  const [isRefreshing, setRefreshing] = useState(false);
  // Mirrors `discovered` so `ignore` filters the list as it stands now.
  const latest = useRef<DiscoveredDevice[]>([]);

  const show = useCallback((next: DiscoveredDevice[]): void => {
    latest.current = next;
    setDiscovered(next);
  }, []);

  const load = useCallback(async (): Promise<void> => {
    try {
      show(await deviceService.listDiscovered());
    } catch (error) {
      report(error);
    }
  }, [report, show]);

  const refresh = useCallback(async (): Promise<void> => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  const ignore = useCallback(
    async (discoveredId: string): Promise<void> => {
      // Optimistic; on refusal the list is reloaded from the server.
      show(latest.current.filter(row => row.discovered_id !== discoveredId));
      try {
        await deviceService.ignoreDiscovered(discoveredId);
      } catch (error) {
        report(error);
        await load();
      }
    },
    [load, report, show],
  );

  useEffect(() => {
    load()
      .catch(error => logger.error('Could not load discovered devices', error))
      .finally(() => setLoading(false));
  }, [load]);

  return {discovered, isLoading, isRefreshing, refresh, ignore};
}
