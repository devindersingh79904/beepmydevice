/** Test environment: stubs the globals jsdom lacks. */

import '@testing-library/jest-dom/vitest';
import {vi} from 'vitest';

/** A WebSocket that connects to nothing and never fires. */
class StubWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = StubWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: {data: string}) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  send(): void {
    // Nothing asserts on sent frames.
  }

  close(): void {
    this.readyState = StubWebSocket.CLOSED;
  }
}

vi.stubGlobal('WebSocket', StubWebSocket);
