/**
 * The caller's current network record (FEAT-009): its name, WiFi name, router
 * MACs, and whether the caller administers it. Shared, because Settings, the
 * dashboard tile and the device details all read it, and a rename must show in
 * all of them. Reloaded when a structural status frame arrives (a member
 * removed or leaving changes which network is current, BE-027) and when the
 * tab comes back into view.
 */

import {createContext, useCallback, useContext, useMemo, useState} from 'react';
import type {ReactElement, ReactNode} from 'react';

import {useDevices} from '@/contexts/DeviceContext';
import {useOnReturn} from '@/hooks/useOnReturn';
import {useReloadOn} from '@/hooks/useReloadOn';
import {useResource} from '@/hooks/useResource';
import * as networkService from '@/services/network.service';
import type {ApiError} from '@/types/api';
import {NO_NETWORK_CODE} from '@/types/api';
import type {NetworkRecord} from '@/types/models';
import {toVisibleErrors} from '@/utils/api-client';
import {coalesce} from '@/utils/serial';

interface NetworkContextValue {
  /** Null until loaded, and when the caller has no network yet. */
  network: NetworkRecord | null;
  /** True once a first load has finished, successfully or not. */
  loaded: boolean;
  errors: ApiError[];
  /** Renames the network, then reloads it. Throws the API's errors for the form to show. */
  rename: (name: string) => Promise<void>;
  reload: () => Promise<void>;
}

const NetworkContext = createContext<NetworkContextValue | null>(null);

/**
 * A NETWORK_002 answer to GET /networks/current means the caller has no
 * network yet (nothing registered, or just removed from one): that is a state
 * to show, not an error to report. Any other code is reported.
 */
export function isNoNetwork(errors: readonly ApiError[]): boolean {
  return errors.length > 0 && errors.every(error => error.code === NO_NETWORK_CODE);
}

export function NetworkProvider({children}: {children: ReactNode}): ReactElement {
  const {revision} = useDevices();
  const [errors, setErrors] = useState<ApiError[]>([]);

  const load = useCallback(async (): Promise<NetworkRecord | null> => {
    setErrors([]);
    try {
      return await networkService.getCurrentNetwork();
    } catch (error) {
      if (isNoNetwork(toVisibleErrors(error))) {
        return null;
      }
      throw error;
    }
  }, []);
  const onError = useCallback((error: unknown) => setErrors(toVisibleErrors(error)), []);
  const {data: network, loaded, reload: reloadNow} = useResource(load, null, onError);
  // Overlapping requests (focus and visibilitychange together, a frame, a
  // rename) share one rerun, as the device list's do.
  const reload = useMemo(() => coalesce(reloadNow), [reloadNow]);

  useReloadOn(revision, reload);

  useOnReturn(() => void reload());

  const rename = useCallback(
    async (name: string) => {
      await networkService.renameNetwork(name);
      await reload();
    },
    [reload],
  );

  const value = useMemo<NetworkContextValue>(
    () => ({network, loaded, errors, rename, reload}),
    [network, loaded, errors, rename, reload],
  );

  return <NetworkContext.Provider value={value}>{children}</NetworkContext.Provider>;
}

/** The current network record. Throws outside the provider. */
export function useNetwork(): NetworkContextValue {
  const context = useContext(NetworkContext);
  if (context === null) {
    throw new Error('useNetwork must be used inside <NetworkProvider>');
  }
  return context;
}
