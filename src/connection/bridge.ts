import { connectToDaemon } from '@buck5/bridge/headless';
import type { BridgeWebSocket, Message } from '@buck5/bridge/types';

type Handler = (payload: unknown) => unknown | Promise<unknown>;
type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** Owns one socket. The shared bridge package performs its identity handshake. */
export class BridgeSession {
  private socket?: BridgeWebSocket;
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
  ) {}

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
      try {
        const ws = connectToDaemon(this.name, this.room, url, () =>
          this.fail('Bridge disconnected.'),
        );
        this.socket = ws;
        ws.addEventListener('error', () =>
          this.fail('Cannot reach the Desktop bridge.'),
        );
        ws.addEventListener('message', (event) => {
          if (this.disposed) return;
          const text = event.data;
          if (text === 'WELCOME') {
            this.welcomed = true;
            if (!requirePeer) finish();
            return;
          }
          if (text === 'ROOM_READY' && this.welcomed) {
            finish();
            return;
          }
          if (['ROOM_FULL', 'ROOM_ERROR', 'GOODBYE', 'STOP'].includes(text)) {
            this.fail(`Bridge session ended: ${text}`);
            return;
          }
          if (text === 'PEER_LEFT' && requirePeer) {
            this.fail('Desktop tool closed.');
            return;
          }
          try {
            const message = JSON.parse(text) as Message<unknown>;
            if (
              message.room !== this.room ||
              typeof message.message !== 'string'
            )
              return;
            const pending = this.pending.get(message.message);
            if (pending) {
              clearTimeout(pending.timer);
              this.pending.delete(message.message);
              pending.resolve(message.payload);
              return;
            }
            const handler = this.handlers.get(message.message);
            if (handler) void this.respond(message, handler);
          } catch {
            /* The server also sends plain-text lifecycle messages. */
          }
        });
      } catch (error) {
        this.fail(error instanceof Error ? error.message : String(error));
      }
    });
  }

  private async respond(message: Message<unknown>, handler: Handler) {
    try {
      const payload = await handler(message.payload);
      if (!this.disposed)
        this.send(message.message.replace(/_request$/, '_response'), payload);
    } catch (error) {
      // Every registered driver must map errors to its tool's documented response.
      // Close on unexpected faults so Desktop does not wait forever for a response.
      this.fail(
        error instanceof Error ? error.message : 'Driver request failed.',
      );
    }
  }

  handle(name: string, handler: Handler) {
    this.handlers.set(`${name}_request`, handler);
  }

  send(message: string, payload?: unknown) {
    if (!this.welcomed || this.disposed || this.socket?.readyState !== 1)
      throw new Error('Bridge is not connected.');
    this.socket.send(
      JSON.stringify({
        room: this.room,
        message,
        ...(payload === undefined ? {} : { payload }),
      }),
    );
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
    // Never broadcast Finished to the shared launcher room.
    this.socket?.close();
  }
}
