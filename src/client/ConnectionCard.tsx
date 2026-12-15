import { settings } from '@settings';
import { Check, Minus } from 'lucide';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import pkg from '../../package.json';
import {
  type ConnectionState,
  DesktopConnection,
} from '../connection/controller';
import { validateEndpoints } from '../connection/endpoints';
import type {
  LaunchContext,
  StartupSettings,
} from '../connection/launch-context';
import { reviewEncoder } from '../publisher/review';
import Icon from './Icon';
import PanelAction from './PanelAction';
import Publisher from './Publisher';

export default function ConnectionCard() {
  const [advanced, setAdvanced] = createSignal(false);
  const [encoderStatus, setEncoderStatus] = createSignal('');
  async function toggleDiagnostics() {
    const visible = setAdvanced(!advanced());
    if (!visible || import.meta.env.MODE === 'browser') return;
    setEncoderStatus('Checking MP4 encoder…');
    try {
      // Same preflight as production, without starting a review job.
      await reviewEncoder();
      if (!disposed) setEncoderStatus('BUCK FFmpeg 8.1.2 · Tools available');
    } catch (cause) {
      if (!disposed)
        setEncoderStatus(
          cause instanceof Error ? cause.message : String(cause),
        );
    }
  }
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
  async function autoConnect() {
    const current = ++revision;
    setSaving(true);
    setError('');
    try {
      const value = await settings.startup();
      if (disposed || current !== revision) return;
      setLaunchContext(value.context);
      setSource(value.source);
      setStartupWarning(value.warning ?? '');
      if (!value.endpoints) {
        setError(
          'Launch Premiere from BUCK5 Desktop to connect automatically. If Premiere was already open, quit it and launch it again from BUCK5.',
        );
        return;
      }
      setApiUrl(value.endpoints.apiUrl);
      setBridgeUrl(value.endpoints.bridgeUrl);
      await connection.connect(value.endpoints);
    } catch (cause) {
      showError(cause);
    } finally {
      if (!disposed && current === revision) setSaving(false);
    }
  }
  onMount(() => {
    void autoConnect();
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
  const phase = () => state().phase;
  const userName = () => {
    const user = state().profile?.user;
    return user ? (user.data.name ?? user._key) : '';
  };
  return (
    <>
      <div class="panel-header">
        <h1>BUCK5</h1>
        <p class="dock-project">
          {launchContext()?.projectName ?? 'Premiere Pro'}
        </p>
        <PanelAction
          class="connection-link"
          label="Advanced / Diagnostics"
          pressed={advanced()}
          onClick={() => void toggleDiagnostics()}
        >
          <span class={`status-dot status-${phase()}`} />
          {advanced()
            ? 'Close diagnostics'
            : phase() === 'connected'
              ? 'Connected'
              : 'Advanced / Diagnostics'}
        </PanelAction>
      </div>
      <div
        class={
          phase() === 'connected' && !advanced()
            ? 'panel-body dock-body'
            : 'panel-body connect-screen'
        }
      >
        <Show when={phase() !== 'connected'}>
          <h2 class="connect-title">Connect to BUCK5</h2>
          <p class="connect-intro">
            Launch Premiere from the BUCK5 Desktop app to connect automatically.
            If Premiere is already open, quit it and launch it again from BUCK5
            Desktop.
          </p>
        </Show>
        <Show when={advanced()}>
          <Show when={encoderStatus()}>
            <p class="connection-message">{encoderStatus()}</p>
          </Show>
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
        </Show>
        <Show when={startupWarning()}>
          <p class="error" role="alert">
            {startupWarning()}
          </p>
        </Show>
        <Show when={advanced()}>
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
          <p class="connection-message">{state().message}</p>
          <div class="connection-checks">
            <For
              each={
                [
                  ['API', state().api],
                  ['Bridge', state().bridge],
                  ['Tools', state().launcher],
                ] as const
              }
            >
              {([label, ok]) => (
                <span
                  class={ok ? 'check-ok' : ''}
                  title={`${label} ${ok ? 'ready' : 'not ready'}`}
                >
                  {label}
                  <Show when={ok} fallback={<Icon icon={Minus} size={12} />}>
                    <Icon icon={Check} size={12} color="success" />
                  </Show>
                </span>
              )}
            </For>
          </div>
        </Show>
        <Show when={error()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>
        <Show when={checkResult()}>
          <p class="connection-message check-ok">{checkResult()}</p>
        </Show>
        <Show when={phase() !== 'connected' && !advanced()}>
          <div class="connect-actions">
            <button
              type="button"
              class="button-primary"
              disabled={busy()}
              onClick={() => void autoConnect()}
            >
              {busy() ? 'Connecting…' : 'Connect'}
            </button>
            <p class="connect-hint">
              Launch Premiere from BUCK5 Desktop. The panel uses the connection
              supplied by Desktop automatically.
            </p>
          </div>
        </Show>
        <Show when={advanced()}>
          <div class="action-row connection-actions">
            <button
              type="button"
              disabled={busy()}
              onClick={() => void importConnection()}
            >
              Import connection
            </button>
            <Show when={phase() !== 'disconnected'}>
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
            <button
              type="button"
              disabled={busy()}
              onClick={() => void connect()}
            >
              {busy() ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </Show>
        <Show when={phase() === 'connected'}>
          <Publisher connection={connection} launchContext={launchContext()} />
          <Show when={advanced()}>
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
        </Show>
      </div>
      <Show when={advanced() || phase() !== 'connected'}>
        <div class="status-bar" role="status">
          <span class={`status-dot status-${phase()}`} />
          <span class="status-text">
            {phase() === 'connected' && userName()
              ? `Connected as ${userName()}`
              : state().message}
          </span>
          <span class="version">v{pkg.version}</span>
        </div>
      </Show>
    </>
  );
}
