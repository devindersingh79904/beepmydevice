/**
 * The status WebSocket. An upgrade cannot carry an `Authorization` header, so
 * the access token is sent as the first message; the server closes the socket
 * otherwise, and whenever its session ends (SEC-015). The token is read, and
 * renewed if about to expire, at every (re)connect.
 */

import {useEffect, useRef, useState} from 'react';

import type {DeviceStatusFrame} from '@/types/models';
import {env} from '@/config/env';
import {getFreshAccessToken} from '@/utils/api-client';
import {WS_RECONNECT_MAX_MS, WS_RECONNECT_MIN_MS} from '@/utils/constants';
import {getLogger} from '@/utils/logger';

const logger = getLogger('status-socket');

/** A relative path follows the page's scheme, so https pages get wss. */
function socketUrl(): string {
  if (/^wss?:\/\//.test(env.wsPath)) {
    return env.wsPath;
  }
  const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${window.location.host}${env.wsPath}`;
}

interface StatusSocket {
  /** True while the socket is open and authenticated. */
  live: boolean;
}

/**
 * Subscribe to device status frames while mounted.
 *
 * @param enabled - False while signed out.
 * @param onFrame - Kept in a ref so an inline function does not rebuild the socket.
 */
export function useStatusSocket(
  enabled: boolean,
  onFrame: (frame: DeviceStatusFrame) => void,
): StatusSocket {
  const [live, setLive] = useState(false);
  const handlerRef = useRef(onFrame);
  handlerRef.current = onFrame;

  useEffect(() => {
    if (!enabled) {
      setLive(false);
      return;
    }

    let socket: WebSocket | null = null;
    let retryTimer: number | undefined;
    let backoff = WS_RECONNECT_MIN_MS;
    // Stops a close during unmount from scheduling a reconnect.
    let disposed = false;

    const connect = async (): Promise<void> => {
      const token = await getFreshAccessToken();
      if (disposed) {
        return;
      }
      if (token === null) {
        logger.warn('No token stored; not opening the status socket');
        return;
      }

      logger.debug('Opening status socket', {url: socketUrl()});
      socket = new WebSocket(socketUrl());

      socket.onopen = () => {
        // The token must be the first frame.
        socket?.send(token);
        if (!disposed) {
          logger.info('Status socket open');
          setLive(true);
          backoff = WS_RECONNECT_MIN_MS;
        }
      };

      socket.onmessage = event => {
        try {
          const frame = JSON.parse(String(event.data)) as DeviceStatusFrame;
          if (typeof frame.type === 'string') {
            handlerRef.current(frame);
          }
        } catch (error) {
          // One malformed frame must not kill the subscription.
          logger.warn('Discarded a malformed status frame', {error: String(error)});
        }
      };

      socket.onerror = () => {
        // `onclose` always follows and handles the reconnect.
      };

      socket.onclose = () => {
        if (disposed) {
          return;
        }
        setLive(false);
        logger.warn('Status socket closed; reconnecting', {inMs: backoff});
        retryTimer = window.setTimeout(() => void connect(), backoff);
        backoff = Math.min(backoff * 2, WS_RECONNECT_MAX_MS);
      };
    };

    void connect();

    return () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      // Drop the handler first so teardown does not schedule a reconnect.
      if (socket !== null) {
        socket.onclose = null;
        socket.close();
      }
      setLive(false);
    };
  }, [enabled]);

  return {live};
}
