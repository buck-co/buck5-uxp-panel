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
