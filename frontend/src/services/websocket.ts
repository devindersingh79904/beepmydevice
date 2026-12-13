/**
 * Live device status socket. Drops are routine; reconnects with backoff.
 *
 * The access token is read, and renewed if about to expire, each time a socket
 * opens: a reconnect hours later must not present a dead token. The server
 * closes the socket when its session ends (SEC-015), and with WS_SUPERSEDED
 * when the session opened too many (BE-030): that one is not retried on its
 * own, only by reconnectNow.
 */

import Config from 'react-native-config';

import type {DeviceStatusUpdate} from '@/types/device';
import {
  API_ROUTES,
  WS_MAX_RECONNECT_ATTEMPTS,
  WS_RECONNECT_BASE_DELAY_MS,
  WS_RECONNECT_MAX_DELAY_MS,
  WS_SUPERSEDED,
} from '@utils/constants';
import {getFreshAccessToken} from '@utils/api-client';
import {parseStatusFrame} from '@utils/helpers';
import {getLogger} from '@utils/logger';

const logger = getLogger('websocket-service');

const BACKOFF_FACTOR = 2;

let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let attempt = 0;
let shouldConnect = false;
let isOpen = false;

const statusListeners = new Set<(update: DeviceStatusUpdate) => void>();
const connectionListeners = new Set<(connected: boolean) => void>();

function notifyConnection(connected: boolean): void {
  isOpen = connected;
  connectionListeners.forEach(listener => listener(connected));
}

function backoffDelay(): number {
  const delay = WS_RECONNECT_BASE_DELAY_MS * BACKOFF_FACTOR ** attempt;
  return Math.min(delay, WS_RECONNECT_MAX_DELAY_MS);
}

function scheduleReconnect(): void {
  if (!shouldConnect) {
    return;
  }
  if (attempt >= WS_MAX_RECONNECT_ATTEMPTS) {
    // Until the app returns to the foreground or the list is pulled
    // (reconnectNow), not for good (PLAY-038).
    logger.warn(`Giving up after ${attempt} reconnect attempts`);
    return;
  }

  const delay = backoffDelay();
  attempt += 1;
  logger.info(`Reconnecting in ${delay}ms (attempt ${attempt})`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (shouldConnect) {
      openSocket();
    }
  }, delay);
}

/** No Authorization header on a WebSocket handshake: the JWT is the first frame. */
async function authenticate(opened: WebSocket): Promise<void> {
  const token = await getFreshAccessToken();
  if (opened !== socket) {
    return;
  }
  if (token === null) {
    logger.warn('Signed out; not subscribing');
    disconnect();
    return;
  }
  opened.send(token);
}

function openSocket(): void {
  const opened = new WebSocket(`${Config.WS_BASE_URL}${API_ROUTES.WS_STATUS}`);
  socket = opened;

  socket.onopen = (): void => {
    authenticate(opened).catch(error =>
      logger.error('Could not authenticate the status socket', error),
    );
    attempt = 0;
    logger.info('Status socket open');
    notifyConnection(true);
  };

  socket.onmessage = (event: WebSocketMessageEvent): void => {
    let raw: unknown;
    try {
      raw = JSON.parse(String(event.data));
    } catch (error) {
      logger.error('Unparseable status frame', error);
      return;
    }
    // Checked, not cast: a frame of the wrong shape is dropped (PLAY-027).
    const update = parseStatusFrame(raw);
    if (update === null) {
      logger.warn('Ignoring a status frame of an unexpected shape');
      return;
    }
    statusListeners.forEach(listener => listener(update));
  };

  socket.onerror = (): void => {
    // onclose does the reconnecting.
    logger.debug('Status socket error');
  };

  socket.onclose = (event: WebSocketCloseEvent): void => {
    notifyConnection(false);
    socket = null;
    if (event.code === WS_SUPERSEDED) {
      // A reconnect would evict the newest socket in turn (BE-030).
      logger.warn('Status socket superseded by a newer one; not reconnecting');
      return;
    }
    scheduleReconnect();
  };
}

/** Opens the socket as the signed-in user; the token is read at each open. */
export function connect(): void {
  disconnect();
  shouldConnect = true;
  attempt = 0;
  openSocket();
}

/**
 * Opens the socket now if it is meant to be open and is not: after it gave up
 * (PLAY-038, FE-018), or while it waits out a backoff. Called when the app
 * returns to the foreground and on pull-to-refresh. Does nothing while signed
 * out, or while a socket is open or opening.
 */
export function reconnectNow(): void {
  if (!shouldConnect || socket !== null) {
    return;
  }
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  attempt = 0;
  logger.info('Reconnecting the status socket now');
  openSocket();
}

export function disconnect(): void {
  shouldConnect = false;

  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (socket !== null) {
    // Cleared first so a deliberate close does not reconnect.
    socket.onclose = null;
    socket.close();
    socket = null;
    notifyConnection(false);
  }
}

/** Whether the socket is open now; a listener added later hears only changes. */
export function isConnected(): boolean {
  return isOpen;
}

export function onStatusUpdate(
  callback: (update: DeviceStatusUpdate) => void,
): () => void {
  statusListeners.add(callback);
  return () => statusListeners.delete(callback);
}

export function onConnectionChange(
  callback: (connected: boolean) => void,
): () => void {
  connectionListeners.add(callback);
  return () => connectionListeners.delete(callback);
}
