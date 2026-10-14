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

declare const require: (name: 'uxp') => {
  os?: { platform?: () => 'darwin' | 'win32' | 'linux' };
};

export default function Workfiles(props: {
  connection: DesktopConnection;
  launchContext: LaunchContext | null;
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
      if (match.length === 1) setProjectId(match[0].id);
    } catch (error) {
      report(String(error));
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  onMount(() => {
    void refresh();
    void (async () => {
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
          report(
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
    })();
  });
  async function allow() {
    try {
      const path = await allowWorkFolder();
      if (!disposed && path) setFolder(path);
    } catch (error) {
      report(String(error));
    }
  }
  async function launch(
    name: WorkfileTool,
    args: Record<string, unknown> = { newFile: false },
    pipeline = projects().find((project) => project.id === projectId()),
  ): Promise<void> {
    if (!pipeline) throw new Error('Choose the BUCK production first.');
    if (!folder()) throw new Error('Choose Allow project folder first.');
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
        return driver.attach(session, name, pipeline, (options) =>
          launch('SaveDialog', options, pipeline),
        );
      },
      args,
      (reason) => {
        closed = true;
        for (const item of sessions) if (item.closed) sessions.delete(item);
        if (reason !== 'Desktop tool closed.') report(reason);
      },
    );
    if (disposed || closed) {
      session.close();
      return;
    }
    sessions.add(session);
    report(
      `${name === 'OpenDialog' ? 'Open' : 'Save'} workfile is ready in BUCK5 Desktop.`,
    );
  }
  async function open(name: WorkfileTool) {
    setBusy(true);
    setMessage('Opening BUCK5 dialog…');
    try {
      await launch(name, {
        newFile: name === 'SaveDialog' && !(await workfileHost.current()),
      });
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  return (
    <div class="workfiles">
      <div class="card-heading">Workfiles</div>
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
              <option value={project.id} selected={projectId() === project.id}>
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
        <button type="button" disabled={busy()} onClick={() => void allow()}>
          Allow project folder
        </button>
      </div>
      <div class="action-row connection-actions">
        <button
          type="button"
          disabled={busy() || !projectId() || !folder()}
          onClick={() => void open('OpenDialog')}
        >
          Open workfile
        </button>
        <button
          type="button"
          disabled={busy() || !projectId() || !folder()}
          onClick={() => void open('SaveDialog')}
        >
          Save workfile
        </button>
      </div>
      <Show when={message()}>
        <p class="connection-message" role="status">
          {message()}
        </p>
      </Show>
    </div>
  );
}
