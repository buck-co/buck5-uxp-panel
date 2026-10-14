import type { Message } from '@buck5/bridge/types';

type Handler = (payload: unknown) => unknown | Promise<unknown>;
type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** Plain-text lifecycle messages that end a bridge session. */
const ENDED = ['ROOM_FULL', 'ROOM_ERROR', 'GOODBYE', 'STOP'];

/** Protocol trace: message names only, never payloads (they can hold project data). */
export function traceBridge(room: string, ...parts: unknown[]) {
  console.info('[BUCK5 Bridge]', room, ...parts);
}

/**
 * Owns one Desktop bridge socket end to end: identity handshake, lifecycle
 * messages, request dispatch and the built-in `check_features` reply.
 *
 * It deliberately does not use the shared `connectToDaemon` client. That client
 * swaps its own `onmessage` after WELCOME and answers built-ins from its own
 * callback table; sharing one socket with it made replies depend on which
 * dispatcher ran. Only property callbacks are used, which UXP supports.
 */
export class BridgeSession {
  private socket?: WebSocket;
  private pending = new Map<string, Pending>();
  private handlers = new Map<string, Handler>();
  private deadline?: ReturnType<typeof setTimeout>;
  private rejectConnect?: (error: Error) => void;
  private welcomed = false;
  private disposed = false;
  constructor(
    readonly name: string,
    readonly room: string,
    private onDisconnect: (reason: string) => void = () => {},
  ) {
    // Desktop tools may ask which requests this driver implements.
    this.handle('check_features', (payload) => {
      const features = (payload as { features?: unknown } | undefined)
        ?.features;
      return {
        missing: Array.isArray(features)
          ? features.filter(
              (feature) =>
                typeof feature !== 'string' ||
                !this.handlers.has(`${feature}_request`),
            )
          : [],
      };
    });
  }

  get closed() {
    return this.disposed;
  }

  connect(url: string, requirePeer = true, timeoutMs = 8000): Promise<void> {
    if (this.socket || this.disposed)
      return Promise.reject(new Error('Session has already been used.'));
    return new Promise((resolve, reject) => {
      this.rejectConnect = reject;
      const finish = () => {
        clearTimeout(this.deadline);
        this.rejectConnect = undefined;
        resolve();
      };
      this.deadline = setTimeout(
        () => this.fail('Bridge handshake timed out.'),
        timeoutMs,
      );
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch (error) {
        this.fail(error instanceof Error ? error.message : String(error));
        return;
      }
      this.socket = ws;
      ws.onopen = () =>
        ws.send(JSON.stringify({ name: this.name, room: this.room }));
      ws.onerror = () => this.fail('Cannot reach the Desktop bridge.');
      ws.onclose = () => this.fail('Bridge disconnected.');
      ws.onmessage = (event) => {
        if (this.disposed) return;
        const text = String(event.data);
        if (text === 'WELCOME') {
          traceBridge(this.room, 'WELCOME');
          this.welcomed = true;
          if (!requirePeer) finish();
          return;
        }
        if (text === 'ROOM_READY') {
          traceBridge(this.room, 'ROOM_READY');
          if (this.welcomed) finish();
          return;
        }
        if (ENDED.includes(text)) {
          this.fail(`Bridge session ended: ${text}`);
          return;
        }
        if (text === 'PEER_LEFT' && requirePeer) {
          this.fail('Desktop tool closed.');
          return;
        }
        let message: Message<unknown>;
        try {
          message = JSON.parse(text);
        } catch {
          // Other plain-text server notices (PEER_JOINED, ROOM_NOT_READY…).
          return;
        }
        this.dispatch(message);
      };
    });
  }

  private dispatch(message: Message<unknown>) {
    if (message?.room !== this.room || typeof message.message !== 'string')
      return;
    const pending = this.pending.get(message.message);
    if (pending) {
      traceBridge(this.room, 'recv', message.message);
      clearTimeout(pending.timer);
      this.pending.delete(message.message);
      pending.resolve(message.payload);
      return;
    }
    const handler = this.handlers.get(message.message);
    if (!handler) {
      // Desktop will wait for a reply that never comes: make that visible.
      console.warn(
        '[BUCK5 Bridge]',
        this.room,
        'UNHANDLED',
        message.message,
        'registered:',
        [...this.handlers.keys()].join(', '),
      );
      return;
    }
    traceBridge(this.room, 'recv', message.message);
    void this.respond(message, handler);
  }

  private async respond(message: Message<unknown>, handler: Handler) {
    const reply = message.message.replace(/_request$/, '_response');
    try {
      const payload = await handler(message.payload);
      if (!this.disposed) this.send(reply, payload, message.target_peer);
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'Driver request failed.';
      console.error('[BUCK5 Bridge]', this.room, message.message, reason);
      // Every registered driver must map errors to its tool's documented response.
      // Close on unexpected faults so Desktop does not wait forever for a response.
      this.fail(reason);
    }
  }

  handle(name: string, handler: Handler) {
    this.handlers.set(`${name}_request`, handler);
  }

  send(message: string, payload?: unknown, targetPeer?: string) {
    if (!this.welcomed || this.disposed || this.socket?.readyState !== 1)
      throw new Error('Bridge is not connected.');
    this.socket.send(
      JSON.stringify({
        room: this.room,
        message,
        ...(payload === undefined ? {} : { payload }),
        ...(targetPeer ? { target_peer: targetPeer } : {}),
      }),
    );
    traceBridge(this.room, 'sent', message);
  }

  private waitFor<T>(
    message: string,
    transmit: () => void,
    timeoutMs: number,
  ): Promise<T> {
    if (this.pending.has(message))
      return Promise.reject(
        new Error(`A ${message} request is already pending.`),
      );
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(message);
        reject(new Error(`${message} timed out.`));
        // The legacy protocol has no correlation IDs: a late response could
        // otherwise satisfy a later same-kind call on this socket.
        this.fail(`${message} timed out. Reconnect before retrying.`);
      }, timeoutMs);
      this.pending.set(message, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      // Register first: an immediate response must not be lost.
      try {
        transmit();
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(message);
        reject(error);
      }
    });
  }

  request<T>(message: string, payload?: unknown, timeoutMs = 5000) {
    return this.waitFor<T>(
      `${message}_response`,
      () => this.send(`${message}_request`, payload),
      timeoutMs,
    );
  }

  query(timeoutMs = 5000) {
    return this.waitFor<{ names: string[] }>(
      'query_response',
      () => {
        if (!this.welcomed || this.disposed || this.socket?.readyState !== 1)
          throw new Error('Bridge is not connected.');
        this.socket.send(JSON.stringify({ command: 'Query', room: this.room }));
      },
      timeoutMs,
    );
  }

  private fail(reason: string) {
    if (this.disposed) return;
    console.warn('[BUCK5 Bridge]', this.room, reason);
    this.close(reason);
    this.onDisconnect(reason);
  }

  close(reason = 'Connection closed.') {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.deadline);
    const error = new Error(reason);
    this.rejectConnect?.(error);
    this.rejectConnect = undefined;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
    this.handlers.clear();
    const socket = this.socket;
    if (socket) {
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      // Never broadcast Finished to the shared launcher room.
      socket.close();
    }
  }
}
