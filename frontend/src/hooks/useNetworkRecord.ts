/**
 * The caller's current network record (FEAT-009): its name, SSID, router
 * identifiers and member count, and a rename for its admin.
 */

import {useCallback, useEffect, useRef, useState} from 'react';

import {isApiErrorArray} from '@services/api';
import * as networkService from '@services/network';
import {NETWORK_ERROR_CODES} from '@/types/api';
import type {NetworkRecord} from '@/types/network';
import {getLogger} from '@utils/logger';

import {useAsyncAction} from './useAsyncAction';
import {useReportApiErrors} from './useErrors';

const logger = getLogger('use-network-record');

export interface UseNetworkRecordResult {
  /** Null until loaded, and while the caller is on no network. */
  network: NetworkRecord | null;
  /**
   * True only until the first answer arrives. A reload keeps showing the
   * previous record (see isRefreshing), so the rows and the admin controls
   * do not blink out and back while it runs.
   */
  isLoading: boolean;
  /** True while a reload runs after the first answer has arrived. */
  isRefreshing: boolean;
  /**
   * True only once a loaded record says this account administers the
   * network: false before the first answer, on no network, or as a member.
   * A reload keeps the previous answer until its own arrives. Gates every
   * admin-only control (rename, remove), as the API does.
   */
  isAdmin: boolean;
  isRenaming: boolean;
  refresh: () => Promise<void>;
  /** True once renamed; false with the error in the banner (or the field). */
  rename: (name: string) => Promise<boolean>;
}

/** "No network yet" is a state, not a fault: it is not put in the banner. */
function isNoNetwork(error: unknown): boolean {
  return (
    isApiErrorArray(error) &&
    error.some(item => item.code === NETWORK_ERROR_CODES.NO_NETWORK)
  );
}

interface RecordLoader {
  network: NetworkRecord | null;
  hasLoaded: boolean;
  isFetching: boolean;
  /**
   * Shows a record that arrived another way (a rename's answer) and
   * supersedes every load in flight, so none of them can land after it.
   */
  apply: (network: NetworkRecord) => void;
  refresh: () => Promise<void>;
}

/**
 * Loads the record, applying only the newest request's outcome: a slower,
 * older response (or failure) that resolves last is dropped rather than
 * overwriting the newer one.
 */
function useRecordLoader(report: (error: unknown) => void): RecordLoader {
  const [network, setNetwork] = useState<NetworkRecord | null>(null);
  const [hasLoaded, setLoaded] = useState(false);
  const [isFetching, setFetching] = useState(false);
  const latestRequest = useRef(0);

  const apply = useCallback((record: NetworkRecord): void => {
    latestRequest.current += 1;
    setNetwork(record);
    setFetching(false);
    setLoaded(true);
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    latestRequest.current += 1;
    const request = latestRequest.current;
    const isCurrent = (): boolean => request === latestRequest.current;
    setFetching(true);
    try {
      const record = await networkService.getCurrentNetwork();
      if (isCurrent()) {
        setNetwork(record);
      }
    } catch (error) {
      if (!isCurrent()) {
        return;
      }
      if (isNoNetwork(error)) {
        setNetwork(null);
        return;
      }
      report(error);
    } finally {
      if (isCurrent()) {
        setFetching(false);
        setLoaded(true);
      }
    }
  }, [report]);

  return {network, hasLoaded, isFetching, apply, refresh};
}

/**
 * @param reloadKey Loads the record again whenever it changes: the caller
 *   bumps it when this phone may have moved to another network (a claim, a
 *   new device id, a change of role), so the rows never describe the old one.
 *   The previous record stays on screen until the new one arrives.
 */
export function useNetworkRecord(reloadKey?: string): UseNetworkRecordResult {
  const report = useReportApiErrors();
  const loader = useRecordLoader(report);
  const {apply, refresh} = loader;
  const renaming = useAsyncAction(report);
  const {run} = renaming;

  const rename = useCallback(
    (name: string): Promise<boolean> =>
      run(async () => {
        apply(await networkService.renameNetwork(name.trim()));
      }),
    [run, apply],
  );

  useEffect(() => {
    refresh().catch(error => logger.error('Could not load the network', error));
  }, [refresh, reloadKey]);

  const isLoading = !loader.hasLoaded;
  return {
    network: loader.network,
    isLoading,
    isRefreshing: loader.hasLoaded && loader.isFetching,
    isAdmin: !isLoading && loader.network?.is_admin === true,
    isRenaming: renaming.isBusy,
    refresh,
    rename,
  };
}
