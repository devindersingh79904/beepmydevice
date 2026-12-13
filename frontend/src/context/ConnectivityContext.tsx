/**
 * Whether the phone is online, for the offline banner and for what pauses
 * while it is not (FEAT-016): on reconnecting the device list reloads, the
 * status socket reopens and the phone registers again. Heartbeats pause only
 * while there is no network at all (`useIsConnected`): reachability is a
 * guess, and a beat skipped on a wrong guess marks the device OFFLINE.
 * Without a provider (tests, the review-only web build) the app reads as
 * online.
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';

import {
  onConnectivityChange,
  type Connectivity,
} from '@services/connectivity';
import {getLogger} from '@utils/logger';

const logger = getLogger('connectivity');

const ONLINE: Connectivity = {isConnected: true, isOnline: true};

export const ConnectivityContext = createContext<Connectivity>(ONLINE);

export function ConnectivityProvider({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element {
  const [connectivity, setConnectivity] = useState<Connectivity>(ONLINE);

  useEffect(
    () =>
      onConnectivityChange(next => {
        setConnectivity(current => {
          if (
            current.isOnline === next.isOnline &&
            current.isConnected === next.isConnected
          ) {
            // Same object, so consumers do not re-render for nothing.
            return current;
          }
          if (current.isOnline !== next.isOnline) {
            logger.info(next.isOnline ? 'Back online' : 'Offline');
          }
          return next;
        });
      }),
    [],
  );

  return (
    <ConnectivityContext.Provider value={connectivity}>
      {children}
    </ConnectivityContext.Provider>
  );
}

/** True while the phone has a connection (or nothing says it has not). */
export function useIsOnline(): boolean {
  return useContext(ConnectivityContext).isOnline;
}

/** False only while there is no network at all; what pauses heartbeats. */
export function useIsConnected(): boolean {
  return useContext(ConnectivityContext).isConnected;
}
