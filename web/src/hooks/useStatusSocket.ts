/**
 * The status WebSocket. An upgrade cannot carry an `Authorization` header, so
 * the access token is sent as the first message; the server closes the socket
 * otherwise, and whenever its session ends (SEC-015). The token is read, and
 * renewed if about to expire, at every (re)connect.
 *
 * A close with {@link WS_SUPERSEDED} means the server evicted this socket for
 * a newer one of the same session (BE-030): it is not reopened, and the caller
 * is told so, to offer a single manual reconnect instead.
 */

import {useCallback, useEffect, useRef, useState} from 'react';

import type {DeviceStatusFrame} from '@/types/models';
import {env} from '@/config/env';
import {getFreshAccessToken} from '@/utils/api-client';
import {WS_RECONNECT_MAX_MS, WS_RECONNECT_MIN_MS, WS_SUPERSEDED} from '@/utils/constants';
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

export interface StatusSocket {
  /** True while the socket is open and authenticated. */
  live: boolean;
  /**
   * True once the server closed the socket with {@link WS_SUPERSEDED}: live
   * updates are paused in this tab, with no retry scheduled.
   */
  superseded: boolean;
  /** Opens the socket again once, after it was superseded. */
  reconnect: () => void;
}

/** Hands each well-formed frame to `onFrame`; one malformed frame must not kill the subscription. */
function readFrame(data: unknown, onFrame: (frame: DeviceStatusFrame) => void): void {
  try {
    const frame = JSON.parse(String(data)) as DeviceStatusFrame;
    if (typeof frame.type === 'string') {
      onFrame(frame);
    }
  } catch (error) {
    logger.warn('Discarded a malformed status frame', {error: String(error)});
  }
}

interface ConnectionEvents {
  onFrame: (frame: DeviceStatusFrame) => void;
  setLive: (live: boolean) => void;
  /** The server evicted the socket for a newer one; nothing is retried. */
  onSuperseded: () => void;
}

interface Connection {
  /** Stops reconnecting and closes the socket without scheduling another. */
  dispose: () => void;
}

/**
 * Opens the socket, and reopens it on every close with a doubling backoff,
 * until disposed or superseded.
 */
function connectWithRetry({onFrame, setLive, onSuperseded}: ConnectionEvents): Connection {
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
    const opened = new WebSocket(socketUrl());
    socket = opened;
    opened.onopen = () => {
      // The token must be the first frame.
      opened.send(token);
      if (!disposed) {
        logger.info('Status socket open');
        setLive(true);
        backoff = WS_RECONNECT_MIN_MS;
      }
    };
    opened.onmessage = event => readFrame(event.data, onFrame);
    // `onclose` always follows an error and handles the reconnect.
    opened.onerror = () => undefined;
    opened.onclose = (event: CloseEvent) => {
      if (disposed) {
        return;
      }
      setLive(false);
      if (event.code === WS_SUPERSEDED) {
        logger.info('Status socket superseded by another tab; not reconnecting');
        onSuperseded();
        return;
      }
      logger.warn('Status socket closed; reconnecting', {inMs: backoff});
      retryTimer = window.setTimeout(() => void connect(), backoff);
      backoff = Math.min(backoff * 2, WS_RECONNECT_MAX_MS);
    };
  };

  void connect();

  return {
    dispose: () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      // Drop the handler first so teardown does not schedule a reconnect.
      if (socket !== null) {
        socket.onclose = null;
        socket.close();
      }
    },
  };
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
  const [superseded, setSuperseded] = useState(false);
  // Bumped by `reconnect`, which rebuilds the connection.
  const [attempt, setAttempt] = useState(0);
  const handlerRef = useRef(onFrame);
  handlerRef.current = onFrame;

  useEffect(() => {
    setSuperseded(false);
    if (!enabled) {
      setLive(false);
      return undefined;
    }
    const connection = connectWithRetry({
      onFrame: frame => handlerRef.current(frame),
      setLive,
      onSuperseded: () => setSuperseded(true),
    });
    return () => {
      connection.dispose();
      setLive(false);
    };
  }, [enabled, attempt]);

  const reconnect = useCallback(() => setAttempt(value => value + 1), []);

  return {live, superseded, reconnect};
}
