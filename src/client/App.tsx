import { host } from '@host';
import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import pkg from '../../package.json';
import config from '../../uxp.config';
import type { ProjectInfo } from '../host/types';
import './App.css';
import ConnectionCard from './ConnectionCard';
export default function App() {
  const [info, setInfo] = createSignal<ProjectInfo | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const [loaded, setLoaded] = createSignal(false);
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  async function refresh() {
    if (busy()) return;
    setBusy(true);
    setError('');
    try {
      const result = await host.getProjectInfo();
      if (!disposed) {
        setInfo(result);
        setLoaded(true);
      }
    } catch (cause) {
      if (!disposed) {
        setInfo(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  onMount(() => {
    void refresh();
  });
  return (
    <div class="panel">
      <div class="panel-header">
        <h1>{config.name}</h1>
        <span class="host-label">Premiere Pro</span>
      </div>
      <div class="section-heading">
        <h2>Project</h2>
      </div>
      <Show when={host.preview}>
        <p class="preview">Browser preview · sample data</p>
      </Show>
      <div class="tool-card">
        <div class="card-heading">Active project</div>
        <Show
          when={info()}
          fallback={
            <p class="empty-state">
              {error()
                ? 'Project information unavailable.'
                : loaded()
                  ? 'Open a project in Premiere, then refresh.'
                  : 'Reading project…'}
            </p>
          }
        >
          {(project) => (
            <div class="project-fields">
              <div class="field-row">
                <span class="field-label">Project</span>
                <span class="field-value">{project().project}</span>
              </div>
              <div class="field-row">
                <span class="field-label">Sequence</span>
                <span class="field-value">
                  {project().sequence ?? 'No active sequence'}
                </span>
              </div>
            </div>
          )}
        </Show>
        <Show when={error()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>
        <div class="action-row">
          <button
            class="button"
            type="button"
            disabled={busy()}
            onClick={() => void refresh()}
          >
            {busy() ? 'Refreshing…' : 'Refresh project'}
          </button>
        </div>
      </div>
      <ConnectionCard />
      <div class="footer">
        <div class="connection-status">
          <span class={error() ? 'status-dot status-error' : 'status-dot'}>
            ●
          </span>
          <span>
            {host.preview
              ? 'Preview mode'
              : error()
                ? 'Host error'
                : 'Premiere Pro'}
          </span>
        </div>
        <span class="version">v{pkg.version}</span>
      </div>
    </div>
  );
}
