import {
  createClient,
  getAuthProfile,
  getStatus,
  type UserProfile,
} from '@buck5/uxp-client';
import { BridgeSession } from './bridge';
import { type Endpoints, validateEndpoints } from './endpoints';

export type ConnectionState = {
  phase: 'disconnected' | 'connecting' | 'connected' | 'retrying' | 'error';
  message: string;
  api: boolean;
  bridge: boolean;
  launcher: boolean;
  profile?: UserProfile;
};
const initial: ConnectionState = {
  phase: 'disconnected',
  message: 'Connect to BUCK5 Desktop.',
  api: false,
  bridge: false,
  launcher: false,
  profile: undefined,
};

export class DesktopConnection {
  private generation = 0;
  private launcher?: BridgeSession;
  private timer?: ReturnType<typeof setTimeout>;
  private abort?: AbortController;
  private endpoints?: Endpoints;
  private attempts = 0;
  private stopped = false;
  private state: ConnectionState = initial;
  private checks = new Set<BridgeSession>();
  private tools = new Set<BridgeSession>();
  apiClient() {
    if (this.state.phase !== 'connected' || !this.endpoints)
      throw new Error('Connect to BUCK5 Desktop first.');
    return createClient({
      baseUrl: this.endpoints.apiUrl,
      throwOnError: true,
      headers: { 'X-BUCK-APP': 'premiere-uxp' },
    });
  }
  async launchTool(
    name: 'OpenDialog' | 'SaveDialog' | 'Publisher',
    configure: (session: BridgeSession) => unknown,
    args: Record<string, unknown>,
    onClose: (reason: string) => void,
  ) {
    if (this.state.phase !== 'connected' || !this.endpoints || !this.launcher)
      throw new Error('Connect to BUCK5 Desktop first.');
    const generation = this.generation;
    const id = `${name}-premiere-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const session = new BridgeSession(`${id}-driver`, id, (reason) => {
      this.tools.delete(session);
      onClose(reason);
    });
    try {
      await configure(session);
      if (
        session.closed ||
        generation !== this.generation ||
        this.state.phase !== 'connected' ||
        !this.launcher
      )
        throw new Error(
          'The connection or panel closed before opening the tool.',
        );
      this.tools.add(session);
      const ready = session.connect(this.endpoints.bridgeUrl, true, 20000);
      // Attach rejection handling before transmitting; tool startup is asynchronous.
      const outcome = ready.then(
        () => null,
        (error) => error,
      );
      this.launcher.send('launch_tool', { app_name: name, app_id: id, args });
      const error = await outcome;
      if (error) throw error;
      return session;
    } catch (error) {
      session.close();
      this.tools.delete(session);
      throw error;
    }
  }
  constructor(private notify: (state: ConnectionState) => void) {}
  private update(value: Partial<ConnectionState>) {
    this.state = { ...this.state, ...value };
    this.notify(this.state);
  }

  async connect(input: Endpoints) {
    this.disconnect();
    this.stopped = false;
    this.endpoints = validateEndpoints(input);
    this.attempts = 0;
    await this.attempt();
  }

  private async attempt() {
    const endpoints = this.endpoints;
    if (!endpoints || this.stopped) return;
    const generation = ++this.generation;
    this.update({
      ...initial,
      phase: this.attempts ? 'retrying' : 'connecting',
      message: 'Checking Desktop API and login…',
    });
    const current = () => !this.stopped && generation === this.generation;
    const abort = new AbortController();
    this.abort = abort;
    const deadline = setTimeout(() => abort.abort(), 10000);
    try {
      const client = createClient({
        baseUrl: endpoints.apiUrl,
        throwOnError: true,
        headers: { 'X-BUCK-APP': 'premiere-uxp' },
      });
      const status = await getStatus({ client, signal: abort.signal });
      if (
        !status.data ||
        typeof status.data !== 'object' ||
        !('backend' in status.data)
      )
        throw new Error('This address is not the BUCK5 API.');
      const profile = await getAuthProfile({
        client,
        signal: abort.signal,
        throwOnError: false,
      });
      if (profile.response?.status === 401 || profile.response?.status === 403)
        throw new Error('Sign in to BUCK5 Desktop, then reconnect.');
      if (!profile.data?.user?.data)
        throw new Error('BUCK5 did not return a valid signed-in profile.');
      if (!current()) return;
      this.update({
        api: true,
        profile: profile.data,
        message: 'Joining Desktop bridge…',
      });
      const launcher = new BridgeSession(
        `premiere-uxp-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        '_tools_host',
        (reason) => {
          if (current()) this.retry(reason);
        },
      );
      this.launcher = launcher;
      await launcher.connect(endpoints.bridgeUrl, false);
      if (!current()) {
        launcher.close();
        return;
      }
      this.update({ bridge: true });
      const peers = await launcher.query();
      if (!Array.isArray(peers?.names) || !peers.names.includes('buck5'))
        throw new Error(
          'Desktop tool launcher is unavailable. Keep BUCK5 Desktop open and signed in.',
        );
      if (!current()) return;
      this.attempts = 0;
      this.update({
        phase: 'connected',
        launcher: true,
        message: 'Connected to BUCK5 Desktop.',
      });
      this.timer = setTimeout(() => void this.health(generation), 15000);
    } catch (error) {
      if (current())
        this.retry(
          error instanceof Error
            ? error.message
            : 'Could not connect to BUCK5 Desktop.',
        );
    } finally {
      clearTimeout(deadline);
    }
  }

  private async health(generation: number) {
    if (this.stopped || generation !== this.generation) return;
    const abort = new AbortController();
    this.abort = abort;
    const deadline = setTimeout(() => abort.abort(), 10000);
    try {
      const client = createClient({
        baseUrl: this.endpoints?.apiUrl,
        headers: { 'X-BUCK-APP': 'premiere-uxp' },
      });
      const profile = await getAuthProfile({
        client,
        signal: abort.signal,
        throwOnError: false,
      });
      if (profile.response?.status === 401 || profile.response?.status === 403)
        throw new Error('Sign in to BUCK5 Desktop, then reconnect.');
      if (!profile.data?.user?.data)
        throw new Error('Desktop API is unavailable.');
      if (this.stopped || generation !== this.generation) return;
      const peers = await this.launcher?.query();
      if (!peers?.names.includes('buck5'))
        throw new Error('Desktop tool launcher disconnected.');
      if (this.stopped || generation !== this.generation) return;
      this.update({ profile: profile.data });
      this.timer = setTimeout(() => void this.health(generation), 15000);
    } catch (error) {
      if (generation === this.generation)
        this.retry(
          error instanceof Error ? error.message : 'Desktop disconnected.',
        );
    } finally {
      clearTimeout(deadline);
    }
  }

  private retry(message: string) {
    if (this.stopped) return;
    ++this.generation;
    this.abort?.abort();
    this.launcher?.close();
    for (const session of this.checks) session.close();
    this.checks.clear();
    for (const session of this.tools) session.close();
    this.tools.clear();
    clearTimeout(this.timer);
    this.attempts++;
    const retry = this.attempts <= 5;
    this.update({
      ...initial,
      phase: retry ? 'retrying' : 'error',
      message: retry
        ? `${message} Retrying…`
        : `${message} If Desktop restarted, update its connection addresses.`,
    });
    if (retry)
      this.timer = setTimeout(
        () => void this.attempt(),
        Math.min(1000 * 2 ** (this.attempts - 1), 15000),
      );
  }

  async verifyRoundTrip(): Promise<void> {
    if (this.state.phase !== 'connected' || !this.endpoints)
      throw new Error('Connect to Desktop first.');
    const generation = this.generation;
    const id = `premiere-check-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const a = new BridgeSession(`${id}-a`, id);
    const b = new BridgeSession(`${id}-b`, id);
    this.checks.add(a);
    this.checks.add(b);
    const nonce = Math.random().toString(36);
    b.handle('connection_check', (payload) => payload);
    try {
      await Promise.all([
        a.connect(this.endpoints.bridgeUrl),
        b.connect(this.endpoints.bridgeUrl),
      ]);
      const reply = await a.request<{ nonce: string }>('connection_check', {
        nonce,
      });
      if (reply?.nonce !== nonce || generation !== this.generation)
        throw new Error('Bridge round-trip verification failed.');
    } finally {
      a.close();
      b.close();
      this.checks.delete(a);
      this.checks.delete(b);
    }
  }

  disconnect() {
    this.stopped = true;
    ++this.generation;
    clearTimeout(this.timer);
    this.abort?.abort();
    this.launcher?.close();
    this.launcher = undefined;
    for (const session of this.checks) session.close();
    this.checks.clear();
    for (const session of this.tools) session.close();
    this.tools.clear();
    this.update(initial);
  }
}
