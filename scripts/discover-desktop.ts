import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BridgeSession } from '../src/connection/bridge';
import { validateEndpoints } from '../src/connection/endpoints';

// Development setup helper. The shipped panel never runs shell commands.
if (process.platform !== 'darwin')
  throw new Error(
    'Automatic process discovery currently supports macOS. Enter the actual Desktop API/bridge URLs on other platforms.',
  );
const command = Bun.spawn(
  ['/usr/sbin/lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-c', 'Buck5'],
  { stdout: 'pipe', stderr: 'pipe' },
);
const output = await new Response(command.stdout).text();
if ((await command.exited) !== 0)
  throw new Error('No running BUCK5 Desktop listener found.');
const pids = new Set(
  output
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/)[1]),
);
if (pids.size !== 1)
  throw new Error(
    'Multiple Desktop processes found. Enter addresses explicitly.',
  );
const ports = [
  ...new Set(
    [...output.matchAll(/127\.0\.0\.1:(\d+) \(LISTEN\)/g)].map((match) =>
      Number(match[1]),
    ),
  ),
];
let apiUrl: string | undefined;
let bridgeUrl: string | undefined;
for (const port of ports) {
  const url = `http://127.0.0.1:${port}`;
  try {
    const response = await fetch(`${url}/status`, {
      signal: AbortSignal.timeout(2000),
    });
    const data = await response.json();
    if (response.ok && data?.backend && data?.name === 'Pipeline API Server') {
      if (apiUrl)
        throw new Error(
          'Multiple Desktop APIs found. Enter addresses explicitly.',
        );
      apiUrl = url;
      continue;
    }
  } catch {
    /* A bridge port does not respond to HTTP status requests. */
  }
  const session = new BridgeSession(
    `premiere-discovery-${Date.now()}`,
    '_tools_host',
  );
  try {
    await session.connect(`ws://127.0.0.1:${port}`, false, 2000);
    const peers = await session.query(2000);
    if (peers?.names.includes('buck5')) bridgeUrl = `ws://127.0.0.1:${port}`;
  } catch {
    /* Other Desktop listeners are not bridge endpoints. */
  } finally {
    session.close();
  }
}
if (!apiUrl || !bridgeUrl)
  throw new Error(
    'Could not identify both Desktop endpoints. Keep Desktop open and signed in.',
  );
const destination = resolve(process.argv[2] ?? 'connection.local.json');
await writeFile(
  destination,
  `${JSON.stringify(validateEndpoints({ apiUrl, bridgeUrl }), null, 2)}\n`,
);
console.log(`Import this connection file in Premiere: ${destination}`);
