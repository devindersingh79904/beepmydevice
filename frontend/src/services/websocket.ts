/**
 * Live device status socket. Drops are routine; reconnects with backoff.
 *
 * The access token is read, and renewed if about to expire, each time a socket
 * opens: a reconnect hours later must not present a dead token. The server
 * closes the socket when its session ends (SEC-015).
 */

import Config from 'react-native-config';

import type {DeviceStatusUpdate} from '@/types/device';
import {
  API_ROUTES,
  WS_MAX_RECONNECT_ATTEMPTS,
  WS_RECONNECT_BASE_DELAY_MS,
  WS_RECONNECT_MAX_DELAY_MS,
} from '@utils/constants';
import {getFreshAccessToken} from '@utils/api-client';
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
    logger.warn(`Giving up after ${attempt} reconnect attempts`);
    return;
  }

  const delay = backoffDelay();
  attempt += 1;
  logger.info(`Reconnecting in ${delay}ms (attempt ${attempt})`);
  reconnectTimer = setTimeout(() => {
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
    try {
      const update = JSON.parse(String(event.data)) as DeviceStatusUpdate;
      statusListeners.forEach(listener => listener(update));
    } catch (error) {
      logger.error('Unparseable status frame', error);
    }
  };

  socket.onerror = (): void => {
    // onclose does the reconnecting.
    logger.debug('Status socket error');
  };

  socket.onclose = (): void => {
    notifyConnection(false);
    socket = null;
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
