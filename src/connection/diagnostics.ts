import { type ConnectionState, DesktopConnection } from './controller';
import type { Endpoints } from './endpoints';

export { verifyClientTransport } from './client-diagnostics';

/** Read-only native smoke test, callable from the UXP debugger. */
export async function verifyDesktop(endpoints: Endpoints) {
  let latest: ConnectionState | undefined;
  const connection = new DesktopConnection((state) => {
    latest = state;
  });
  try {
    await connection.connect(endpoints);
    const state = latest as ConnectionState | undefined;
    if (state?.phase !== 'connected')
      throw new Error(state?.message ?? 'No connection state.');
    await connection.verifyRoundTrip();
    return {
      api: state.api,
      authenticated: !!state.profile?.user,
      bridge: state.bridge,
      launcher: state.launcher,
      toolRoomRoundTrip: true,
    };
  } finally {
    connection.disconnect();
  }
}
