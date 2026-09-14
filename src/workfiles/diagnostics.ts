import { BridgeSession } from '../connection/bridge';
import { DesktopConnection } from '../connection/controller';
import type { Endpoints } from '../connection/endpoints';
import { createWorkfileAccess, type Entry, workfileAccess } from './access';
import { WorkfileDriver } from './driver';
import { workfileHost } from './premiere';
import { type PipelineProject, projectPath, type WorkfileTool } from './types';

interface CloseOptions {
  setPromptIfDirty(value: boolean): CloseOptions;
  setSaveWorkspace(value: boolean): CloseOptions;
}
declare function require(name: 'premierepro'): {
  Project: {
    getActiveProject(): Promise<{
      path: string;
      close(options: CloseOptions): Promise<boolean>;
    } | null>;
  };
  CloseProjectOptions: new () => CloseOptions;
};
declare function require(name: 'uxp'): {
  storage: { localFileSystem: { getTemporaryFolder(): Promise<Entry> } };
};
const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Opens each real Desktop dialog, observes its startup requests, then closes it. No file writes. */
export async function verifyDialogHandshake(
  endpoints: Endpoints,
  pipeline: PipelineProject,
) {
  const results = [];
  const connection = new DesktopConnection(() => {});
  try {
    await connection.connect(endpoints);
    for (const name of ['OpenDialog', 'SaveDialog'] as const) {
      const requests: string[] = [];
      const driver = new WorkfileDriver(workfileHost, workfileAccess, () => {});
      const session = await connection.launchTool(
        name,
        async (session) => {
          const handle = session.handle.bind(session);
          session.handle = (name, handler) =>
            handle(name, async (payload) => {
              const result = await handler(payload);
              requests.push(name);
              return result;
            });
          await driver.attach(session, name, pipeline, async () => {});
        },
        { newFile: false },
        () => {},
      );
      for (
        let i = 0;
        i < 100 &&
        !(requests.includes('context') && requests.includes('settings'));
        i++
      )
        await pause(100);
      results.push({
        tool: name,
        requests: requests.slice(),
        passed: requests.includes('context') && requests.includes('settings'),
      });
      await pause(250);
      session.close();
    }
    return results;
  } finally {
    connection.disconnect();
  }
}

/** Writes only to a fresh UXP temporary folder. Never saves or closes an artist project. */
export async function verifyTemporaryProjects(
  endpoints: Endpoints,
  pipeline: PipelineProject,
) {
  const api = require('premierepro');
  const original = await workfileHost.current();
  const folder = await (
    await require('uxp').storage.localFileSystem.getTemporaryFolder()
  ).createFolder(`workfile-check-${Date.now()}`);
  const files = createWorkfileAccess(async () => folder);
  const first = projectPath(`${folder.nativePath}/first.prproj`);
  const second = projectPath(`${folder.nativePath}/nested/second.prproj`);
  const third = projectPath(`${folder.nativePath}/from-template.prproj`);
  const results: Record<string, unknown>[] = [],
    messages: string[] = [],
    sessions: BridgeSession[] = [];
  const evidence = {
    results,
    messages,
    nonemptyFiles: false,
    originalProjectRestored: false,
  };
  const driver = new WorkfileDriver(workfileHost, files, (message) =>
    messages.push(message),
  );
  async function room(tool: WorkfileTool) {
    const id = `native-workfile-check-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const a = new BridgeSession(`${id}-driver`, id),
      b = new BridgeSession(`${id}-tester`, id);
    sessions.push(a, b);
    await driver.attach(a, tool, pipeline, async () => {});
    await Promise.all([
      a.connect(endpoints.bridgeUrl),
      b.connect(endpoints.bridgeUrl),
    ]);
    return b;
  }
  async function closeTemporary() {
    const active = await api.Project.getActiveProject();
    const prefix = first.slice(0, -'first.prproj'.length);
    if (active?.path && projectPath(active.path).startsWith(prefix)) {
      const options = new api.CloseProjectOptions()
        .setPromptIfDirty(false)
        .setSaveWorkspace(false);
      if (!(await active.close(options)))
        throw new Error('Temporary project cleanup failed.');
    }
  }
  try {
    let peer = await room('SaveDialog');
    const created = await peer.request<{ status: string }>(
      'create_file',
      { target_path: first },
      30000,
    );
    results.push({ create: created });
    if (created.status !== 'success') throw new Error(messages.join('; '));
    const saved = await peer.request<{ status: string }>(
      'save_file',
      { target_path: second, overwrite: false, create_new_file: false },
      30000,
    );
    results.push({ saveAs: saved });
    if (saved.status !== 'success') throw new Error(messages.join('; '));
    const collision = await peer.request<{ status: string }>(
      'save_file',
      { target_path: second, overwrite: false },
      30000,
    );
    results.push({ collision });
    if (collision.status !== 'failed')
      throw new Error('Overwrite guard failed.');
    await closeTemporary();
    peer = await room('OpenDialog');
    results.push({
      open: await peer.request(
        'open_file',
        { filepath: second, options: {} },
        30000,
      ),
    });
    if ((await workfileHost.current())?.path !== second)
      throw new Error('Saved project did not become active.');
    results.push({ save: await peer.request('save_file', undefined, 30000) });
    await closeTemporary();
    peer = await room('SaveDialog');
    const fromTemplate = await peer.request<{ status: string }>(
      'create_file',
      { target_path: third, template_path: first },
      30000,
    );
    results.push({ fromTemplate });
    if (fromTemplate.status !== 'success') throw new Error(messages.join('; '));
    for (const path of [first, second, third]) await files.verify(path);
    evidence.nonemptyFiles = true;
    return evidence;
  } finally {
    for (const session of sessions) session.close();
    await closeTemporary();
    const restored = await workfileHost.current();
    evidence.originalProjectRestored =
      restored?.id === original?.id && restored?.path === original?.path;
  }
}
