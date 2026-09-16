import { settings } from '@settings';
import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import {
  type ConnectionState,
  DesktopConnection,
} from '../connection/controller';
import { validateEndpoints } from '../connection/endpoints';
import type {
  LaunchContext,
  StartupSettings,
} from '../connection/launch-context';
import Publisher from './Publisher';
import Workfiles from './Workfiles';

export default function ConnectionCard() {
  const [apiUrl, setApiUrl] = createSignal('');
  const [bridgeUrl, setBridgeUrl] = createSignal('');
  const [launchContext, setLaunchContext] = createSignal<LaunchContext | null>(
    null,
  );
  const [source, setSource] = createSignal<StartupSettings['source']>('manual');
  const [startupWarning, setStartupWarning] = createSignal('');
  const [state, setState] = createSignal<ConnectionState>({
    phase: 'disconnected',
    message: 'Connect to BUCK5 Desktop.',
    api: false,
    bridge: false,
    launcher: false,
  });
  const [error, setError] = createSignal('');
  const [checking, setChecking] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [checkResult, setCheckResult] = createSignal('');
  let disposed = false;
  let revision = 0;
  const connection = new DesktopConnection((value) => {
    if (!disposed) setState(value);
  });
  onCleanup(() => {
    disposed = true;
    revision++;
    connection.disconnect();
  });
  onMount(() => {
    const current = revision;
    void settings
      .startup()
      .then((value) => {
        if (disposed || current !== revision) return;
        setLaunchContext(value.context);
        setSource(value.source);
        setStartupWarning(value.warning ?? '');
        if (value.endpoints) {
          setApiUrl(value.endpoints.apiUrl);
          setBridgeUrl(value.endpoints.bridgeUrl);
          void connection.connect(value.endpoints).catch(showError);
        }
      })
      .catch(showError);
  });
  function showError(cause: unknown) {
    if (!disposed)
      setError(cause instanceof Error ? cause.message : String(cause));
  }
  async function connect() {
    const current = ++revision;
    setSaving(true);
    setError('');
    setCheckResult('');
    try {
      const value = validateEndpoints({
        apiUrl: apiUrl(),
        bridgeUrl: bridgeUrl(),
      });
      await settings.save(value);
      if (!disposed && current === revision) setSource('manual');
      if (!disposed && current === revision) await connection.connect(value);
    } catch (cause) {
      showError(cause);
    } finally {
      if (!disposed) setSaving(false);
    }
  }
  async function importConnection() {
    const current = ++revision;
    setError('');
    try {
      const value = await settings.pick();
      if (disposed || current !== revision || !value) return;
      setApiUrl(value.apiUrl);
      setBridgeUrl(value.bridgeUrl);
      await connect();
    } catch (cause) {
      showError(cause);
    }
  }
  async function check() {
    setChecking(true);
    setCheckResult('');
    setError('');
    try {
      await connection.verifyRoundTrip();
      if (!disposed) setCheckResult('Dedicated room round-trip passed.');
    } catch (cause) {
      showError(cause);
    } finally {
      if (!disposed) setChecking(false);
    }
  }
  const busy = () =>
    saving() || state().phase === 'connecting' || state().phase === 'retrying';
  return (
    <div class="tool-card connection-card">
      <div class="card-heading">BUCK5 Desktop</div>
      <Show when={source() === 'environment'}>
        <p class="connection-message">
          Connection from Premiere’s BUCK5 launch.
        </p>
      </Show>
      <Show when={launchContext()}>
        {(context) => (
          <p class="connection-message">
            Launch production: {context().projectName ?? 'Unspecified'}
            {context().projectId ? ` (${context().projectId})` : ''}
            {' · Software: '}
            {context().softwareId ?? 'Unspecified'}
          </p>
        )}
      </Show>
      <Show when={startupWarning()}>
        <p class="error" role="alert">
          {startupWarning()}
        </p>
      </Show>
      <label class="field-row">
        <span class="field-label">API</span>
        <input
          class="field-value"
          aria-label="BUCK5 API address"
          value={apiUrl()}
          placeholder="http://localhost:port"
          onInput={(event) => {
            revision++;
            setApiUrl(event.currentTarget.value);
          }}
        />
      </label>
      <label class="field-row">
        <span class="field-label">Bridge</span>
        <input
          class="field-value"
          aria-label="BUCK5 bridge address"
          value={bridgeUrl()}
          placeholder="ws://localhost:port"
          onInput={(event) => {
            revision++;
            setBridgeUrl(event.currentTarget.value);
          }}
        />
      </label>
      <p class="connection-message" role="status">
        {state().message}
      </p>
      <div class="connection-checks">
        <span class={state().api ? 'check-ok' : ''}>
          API {state().api ? '✓' : '—'}
        </span>
        <span class={state().bridge ? 'check-ok' : ''}>
          Bridge {state().bridge ? '✓' : '—'}
        </span>
        <span class={state().launcher ? 'check-ok' : ''}>
          Tools {state().launcher ? '✓' : '—'}
        </span>
      </div>
      <Show when={state().profile}>
        {(profile) => (
          <p class="connection-message">
            Signed in: {profile().user.data.name ?? profile().user._key}
          </p>
        )}
      </Show>
      <Show when={error()}>
        <p class="error" role="alert">
          {error()}
        </p>
      </Show>
      <Show when={checkResult()}>
        <p class="connection-message check-ok">{checkResult()}</p>
      </Show>
      <div class="action-row connection-actions">
        <button
          type="button"
          disabled={busy()}
          onClick={() => void importConnection()}
        >
          Import connection
        </button>
        <Show when={state().phase !== 'disconnected'}>
          <button
            type="button"
            onClick={() => {
              revision++;
              connection.disconnect();
              setCheckResult('');
            }}
          >
            Disconnect
          </button>
        </Show>
        <button type="button" disabled={busy()} onClick={() => void connect()}>
          {busy() ? 'Connecting…' : 'Connect'}
        </button>
      </div>
      <Show when={state().phase === 'connected'}>
        <Workfiles connection={connection} launchContext={launchContext()} />
        <Publisher connection={connection} launchContext={launchContext()} />
        <div class="action-row">
          <button
            type="button"
            disabled={checking()}
            onClick={() => void check()}
          >
            {checking() ? 'Checking bridge…' : 'Verify tool room'}
          </button>
        </div>
      </Show>
    </div>
  );
}
