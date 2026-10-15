import { resolve } from 'node:path';
import config from '../uxp.config.ts';
import { outputs } from './outputs.ts';

// UXP Developer Tool's CLI socket. UDT must be running; it forwards commands to
// the connected Premiere. Console output from the panel is only delivered to the
// connection that loaded it, so --logs keeps this connection open after loading.
const UDT_URL = 'ws://127.0.0.1:14001/socket/cli';

interface Options {
  logs?: boolean;
  onLog?: (level: string, message: string) => void;
}

/** Load (or reload) dist/plugin into the running Premiere through UDT. */
export function reloadPlugin(options: Options = {}): Promise<string> {
  const provider = {
    type: 'disk',
    id: config.id,
    path: resolve(outputs.plugin),
  };
  return new Promise((done, fail) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(UDT_URL);
    } catch {
      fail(new Error('UXP Developer Tool is not running.'));
      return;
    }
    let clientId: number | undefined;
    let loaded = false;
    const timer = setTimeout(() => {
      socket.close();
      fail(
        new Error(
          clientId === undefined
            ? 'Premiere is not connected to UXP Developer Tool.'
            : 'UXP Developer Tool did not answer the load request.',
        ),
      );
    }, 10000);
    socket.onerror = () => {
      clearTimeout(timer);
      fail(new Error('UXP Developer Tool is not running (port 14001).'));
    };
    socket.onopen = () =>
      socket.send(JSON.stringify({ command: 'clientsList', requestId: 1 }));
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (
        message.command === 'didAddRuntimeClient' &&
        message.app?.appId === 'premierepro'
      )
        clientId = message.id;
      if (message.command === 'didCompleteConnection') {
        if (clientId === undefined) {
          clearTimeout(timer);
          socket.close();
          fail(new Error('Premiere is not connected to UXP Developer Tool.'));
          return;
        }
        socket.send(
          JSON.stringify({
            command: 'proxy',
            requestId: 2,
            clientId,
            message: {
              command: 'Plugin',
              action: 'load',
              params: { provider },
              breakOnStart: false,
            },
          }),
        );
      }
      if (message.requestId === 2 && !loaded) {
        loaded = true;
        clearTimeout(timer);
        if (message.error) {
          socket.close();
          fail(new Error(message.error));
          return;
        }
        if (!options.logs) socket.close();
        done(`Loaded ${outputs.plugin} into Premiere.`);
      }
      if (options.logs && message.command === 'hostAppLog') {
        const text: string = message.details?.message ?? '';
        if (text.startsWith('[console] '))
          options.onLog?.(message.details.level, text.slice(10));
      }
    };
  });
}

if (import.meta.main) {
  const logs = process.argv.includes('--logs');
  try {
    console.log(
      await reloadPlugin({
        logs,
        onLog: (level, message) =>
          console.log(
            `${new Date().toISOString().slice(11, 23)} ${level.padEnd(7)} ${message}`,
          ),
      }),
    );
    if (logs) console.log('Streaming panel console. Ctrl+C to stop.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
