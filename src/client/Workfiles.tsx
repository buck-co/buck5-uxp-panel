import { getProjects } from '@buck5/uxp-client';
import {
  allowWorkFolder,
  allowWorkFolderAt,
  loadWorkFolder,
  workfileAccess,
} from '@workfile-access';
import { workfileHost } from '@workfile-host';
import { RefreshCcw } from 'lucide';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { BridgeSession } from '../connection/bridge';
import type { DesktopConnection } from '../connection/controller';
import type { LaunchContext } from '../connection/launch-context';
import { buckProjectFolder } from '../paths';
import { WorkfileDriver } from '../workfiles/driver';
import type { PipelineProject, WorkfileTool } from '../workfiles/types';
import { IconButton } from './Icon';
import PanelAction from './PanelAction';

declare const require: (name: 'uxp') => {
  os?: { platform?: () => 'darwin' | 'win32' | 'linux' };
};

export default function Workfiles(props: {
  connection: DesktopConnection;
  launchContext: LaunchContext | null;
  disabled: boolean;
  onBusy: (value: boolean) => void;
  refreshSelection: () => void;
}) {
  const [projects, setProjects] = createSignal<PipelineProject[]>([]),
    [projectId, setProjectId] = createSignal('');
  const [folder, setFolder] = createSignal(''),
    [message, setMessage] = createSignal(''),
    [busy, setBusy] = createSignal(false);
  const sessions = new Set<BridgeSession>();
  let disposed = false;
  const report = (value: string) => {
    if (!disposed) setMessage(value);
    console.info(`[BUCK5 Workfiles] ${value}`);
  };
  const driver = new WorkfileDriver(workfileHost, workfileAccess, report);
  onCleanup(() => {
    disposed = true;
    for (const session of sessions) session.close();
  });
  async function refresh() {
    setBusy(true);
    try {
      const { data } = await getProjects({
        client: props.connection.apiClient(),
      });
      const current = await workfileHost.current();
      if (disposed) return;
      const list = data.map((project) => ({
        id: String(project._key),
        name: project.data.name,
      }));
      setProjects(list);
      if (!list.some((project) => project.id === projectId())) setProjectId('');
      const match = list.filter((project) =>
        current?.path.split('/').includes(project.name),
      );
      const id = props.launchContext?.projectId;
      if (id && list.some((item) => item.id === id)) setProjectId(id);
      else if (!id && match.length === 1) setProjectId(match[0].id);
    } catch (error) {
      report(String(error));
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  onMount(() => {
    void refresh();
  });
  async function ensureFolder() {
    const project = props.launchContext?.projectName;
    if (project) {
      try {
        const platform =
          typeof require === 'function'
            ? (require('uxp').os?.platform?.() ?? 'darwin')
            : 'darwin';
        const path = await allowWorkFolderAt(
          buckProjectFolder(project, platform),
        );
        if (!disposed) setFolder(path);
        return;
      } catch (error) {
        console.warn(
          `BUCK project folder was not opened automatically: ${String(error)}`,
        );
      }
    }
    try {
      const path = await loadWorkFolder();
      if (!disposed) setFolder(path ?? '');
    } catch (error) {
      report(String(error));
    }
  }
  async function allow() {
    try {
      const path = await allowWorkFolder();
      if (!disposed && path) setFolder(path);
    } catch (error) {
      report(String(error));
    }
  }
  const [recover, setRecover] = createSignal(false);
  const [active, setActive] = createSignal(false);
  function updateActive() {
    for (const session of sessions)
      if (session.closed) sessions.delete(session);
    const value = sessions.size > 0;
    setActive(value);
    props.onBusy(value);
  }
  async function launch(
    name: WorkfileTool | 'LoaderDialog',
    args: Record<string, unknown> = { newFile: false },
    pipeline = projects().find((project) => project.id === projectId()),
  ): Promise<void> {
    if (!pipeline) throw new Error('Choose the BUCK production first.');
    if (name !== 'LoaderDialog' && !folder())
      throw new Error('Choose Allow project folder first.');
    if (disposed) return;
    let closed = false;
    const session = await props.connection.launchTool(
      name,
      (session) => {
        if (disposed) {
          session.close();
          return;
        }
        sessions.add(session);
        updateActive();
        if (name === 'LoaderDialog') {
          session.handle('context', async () => ({
            host: 'premierepro',
            project: pipeline.name,
            project_id: pipeline.id,
            full_path: (await workfileHost.current())?.path ?? '',
          }));
          session.handle('settings', () => ({
            entity_types: ['Edit'],
            supported_publish_types: [],
          }));
          return;
        }
        return driver.attach(session, name, pipeline, (options) =>
          launch('SaveDialog', options, pipeline),
        );
      },
      args,
      (reason) => {
        closed = true;
        for (const item of sessions) if (item.closed) sessions.delete(item);
        if (disposed) return;
        updateActive();
        if (reason !== 'Desktop tool closed.') report(reason);
        else {
          setMessage('');
          if (!sessions.size && name !== 'LoaderDialog')
            props.refreshSelection();
        }
      },
    );
    if (disposed || closed) {
      session.close();
      return;
    }
    sessions.add(session);
    if (name === 'LoaderDialog') {
      report(
        'Loader is open in Desktop. Premiere import actions are not enabled yet.',
      );
      return;
    }
    report(
      `${name === 'OpenDialog' ? 'Open' : 'Save'} workfile is ready in BUCK5 Desktop.`,
    );
  }
  async function open(name: WorkfileTool | 'LoaderDialog') {
    if (busy() || active() || props.disabled) return;
    if (!projectId()) {
      setRecover(true);
      return;
    }
    setRecover(false);
    props.onBusy(true);
    setBusy(true);
    setMessage('Opening BUCK5 dialog…');
    try {
      if (name !== 'LoaderDialog' && !folder()) {
        await ensureFolder();
        if (!folder()) {
          setRecover(true);
          setMessage('Allow the project folder to open workfile dialogs.');
          return;
        }
      }
      await launch(
        name,
        name === 'LoaderDialog'
          ? {}
          : {
              newFile: name === 'SaveDialog' && !(await workfileHost.current()),
            },
      );
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
    } finally {
      if (!disposed) {
        setBusy(false);
        updateActive();
      }
    }
  }
  return (
    <>
      <div class="tool-strip">
        <For each={['OpenDialog', 'SaveDialog', 'LoaderDialog'] as const}>
          {(name, index) => (
            <PanelAction
              disabled={props.disabled || busy() || active()}
              onClick={() => void open(name)}
            >
              {['Open', 'Save', 'Load'][index()]} ↗
            </PanelAction>
          )}
        </For>
        <span>Publish</span>
      </div>
      <Show when={!busy() && recover()}>
        <div class="workfiles">
          <button type="button" onClick={() => setRecover(false)}>
            Close workfile settings
          </button>
          <label class="field-row">
            <span class="field-label">Production</span>
            <select
              class="field-value"
              aria-label="BUCK production"
              value={projectId()}
              onChange={(event) => setProjectId(event.currentTarget.value)}
            >
              <option value="" selected={!projectId()}>
                Choose production…
              </option>
              <For each={projects()}>
                {(project) => (
                  <option
                    value={project.id}
                    selected={projectId() === project.id}
                  >
                    {project.name}
                  </option>
                )}
              </For>
            </select>
          </label>
          <p class="connection-message">Shot workfiles · .prproj</p>
          <Show when={folder()}>
            <p class="connection-message">Allowed folder: {folder()}</p>
          </Show>
          <div class="action-row connection-actions">
            <IconButton
              icon={RefreshCcw}
              label="Refresh productions"
              disabled={busy()}
              onClick={() => void refresh()}
            />
            <button
              type="button"
              disabled={busy()}
              onClick={() => void allow()}
            >
              Allow project folder
            </button>
          </div>
        </div>
      </Show>
      <Show when={message()}>
        <p class="connection-message" role="status">
          {message()}
        </p>
      </Show>
    </>
  );
}
