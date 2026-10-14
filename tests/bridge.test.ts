import { afterEach, describe, expect, test } from 'bun:test';
import { BridgeSession } from '../src/connection/bridge';
import { validateEndpoints } from '../src/connection/endpoints';

const sessions: BridgeSession[] = [];
const servers: Array<ReturnType<typeof Bun.serve>> = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.close();
  for (const server of servers.splice(0)) server.stop(true);
});
function server(
  onMessage: (
    ws: { send(value: string): unknown; close(): unknown },
    message: Record<string, unknown>,
  ) => void,
) {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request, server) {
      if (server.upgrade(request)) return;
      return new Response('upgrade', { status: 400 });
    },
    websocket: {
      message(ws, data) {
        const message = JSON.parse(String(data));
        if (message.name) {
          ws.send('WELCOME');
          ws.send('ROOM_READY');
        } else onMessage(ws, message);
      },
    },
  });
  servers.push(server);
  return `ws://127.0.0.1:${server.port}`;
}
function session() {
  const s = new BridgeSession('test', 'test-room');
  sessions.push(s);
  return s;
}
describe('BUCK5 session lifecycle', () => {
  test('answers Publisher startup requests through a single socket dispatcher', async () => {
    const NativeWebSocket = globalThis.WebSocket;
    // Model a host socket that provides property callbacks but cannot attach
    // an independent DOM listener alongside the shared client's onmessage.
    globalThis.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        const socket = Reflect.construct(target, args) as WebSocket;
        socket.addEventListener = () => {
          throw new Error('Independent socket listeners are unavailable.');
        };
        return socket;
      },
    });
    try {
      let received!: (value: unknown) => void;
      const reply = new Promise((resolve) => {
        received = resolve;
      });
      const s = session();
      s.handle('context', () => ({ host: 'premierepro', full_path: '' }));
      s.handle('publish_items', () => ({ value: [{ id: 'sequence' }] }));
      await s.connect(
        server((ws, message) => {
          if (message.message === 'startup_request')
            ws.send(
              JSON.stringify({ room: s.room, message: 'context_request' }),
            );
          if (message.message === 'context_response') {
            expect(message.payload).toEqual({
              host: 'premierepro',
              full_path: '',
            });
            ws.send(
              JSON.stringify({
                room: s.room,
                message: 'publish_items_request',
              }),
            );
          }
          if (message.message === 'publish_items_response')
            received(message.payload);
        }),
      );
      s.send('startup_request');
      expect(await reply).toEqual({ value: [{ id: 'sequence' }] });
    } finally {
      globalThis.WebSocket = NativeWebSocket;
    }
  });
  test('reports missing features from its own handler table', async () => {
    let received!: (value: unknown) => void;
    const reply = new Promise((resolve) => {
      received = resolve;
    });
    const s = session();
    s.handle('publish_items', () => ({ value: [] }));
    await s.connect(
      server((ws, message) => {
        if (message.message === 'go')
          ws.send(
            JSON.stringify({
              room: s.room,
              message: 'check_features_request',
              payload: { features: ['publish_items', 'thumbnail'] },
            }),
          );
        if (message.message === 'check_features_response')
          received(message.payload);
      }),
    );
    s.send('go');
    expect(await reply).toEqual({ missing: ['thumbnail'] });
  });
  test('addresses replies to the requesting peer', async () => {
    let received!: (value: unknown) => void;
    const reply = new Promise((resolve) => {
      received = resolve;
    });
    const s = session();
    s.handle('context', () => ({ host: 'premierepro' }));
    await s.connect(
      server((ws, message) => {
        if (message.message === 'go')
          ws.send(
            JSON.stringify({
              room: s.room,
              message: 'context_request',
              target_peer: 'publisher-window',
            }),
          );
        if (message.message === 'context_response') received(message);
      }),
    );
    s.send('go');
    expect(await reply).toMatchObject({
      message: 'context_response',
      target_peer: 'publisher-window',
      payload: { host: 'premierepro' },
    });
  });
  test('ends the session when Desktop stops it or a handler throws', async () => {
    const reasons: string[] = [];
    const stopped = new BridgeSession('test', 'test-room', (reason) =>
      reasons.push(reason),
    );
    sessions.push(stopped);
    await stopped.connect(
      server((ws, message) => {
        if (message.message === 'go') ws.send('STOP');
      }),
    );
    stopped.send('go');
    await Bun.sleep(20);
    expect(stopped.closed).toBe(true);
    const failing = new BridgeSession('test', 'test-room', (reason) =>
      reasons.push(reason),
    );
    sessions.push(failing);
    failing.handle('publish', () => {
      throw new Error('Premiere refused.');
    });
    await failing.connect(
      server((ws, message) => {
        if (message.message === 'go')
          ws.send(
            JSON.stringify({ room: failing.room, message: 'publish_request' }),
          );
      }),
    );
    failing.send('go');
    await Bun.sleep(20);
    expect(failing.closed).toBe(true);
    expect(reasons).toEqual([
      'Bridge session ended: STOP',
      'Premiere refused.',
    ]);
  });
  test('captures immediate responses and preserves falsy payloads', async () => {
    const url = server((ws, message) =>
      ws.send(
        JSON.stringify({
          room: message.room,
          message: 'echo_response',
          payload: message.payload,
        }),
      ),
    );
    const s = session();
    await s.connect(url);
    expect(await s.request<boolean>('echo', false)).toBe(false);
    expect(await s.request<number>('echo', 0)).toBe(0);
  });
  test('rejects duplicate same-kind calls and pending calls on disposal', async () => {
    const s = session();
    await s.connect(server(() => {}));
    const pending = s.request('slow');
    await expect(s.request('slow')).rejects.toThrow('already pending');
    s.close();
    await expect(pending).rejects.toThrow('Connection closed');
  });
  test('retires timed-out sessions so late responses cannot satisfy a retry', async () => {
    let respond = false;
    const s = session();
    await s.connect(
      server((ws, message) => {
        if (respond)
          ws.send(
            JSON.stringify({
              room: message.room,
              message: 'echo_response',
              payload: 1,
            }),
          );
      }),
    );
    await expect(s.request('echo', null, 20)).rejects.toThrow('timed out');
    respond = true;
    await expect(s.request('echo')).rejects.toThrow('not connected');
  });
  test('ignores responses from a different room', async () => {
    const s = session();
    await s.connect(
      server((ws) =>
        ws.send(
          JSON.stringify({
            room: 'other-room',
            message: 'echo_response',
            payload: 'wrong',
          }),
        ),
      ),
    );
    await expect(s.request('echo', null, 20)).rejects.toThrow('timed out');
  });
  test('accepts only explicit local endpoints', () => {
    expect(
      validateEndpoints({
        apiUrl: ' http://localhost:1234/ ',
        bridgeUrl: 'ws://127.0.0.1:5678',
      }),
    ).toEqual({
      apiUrl: 'http://localhost:1234',
      bridgeUrl: 'ws://localhost:5678',
    });
    for (const apiUrl of [
      'https://example.com:443',
      'http://localhost:0',
      'http://localhost:70000',
      'http://user:secret@localhost:1234',
      'http://localhost:1234/path',
    ])
      expect(() =>
        validateEndpoints({ apiUrl, bridgeUrl: 'ws://localhost:5678' }),
      ).toThrow();
  });
});
