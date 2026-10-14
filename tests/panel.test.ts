import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { build } from 'vite';
import config from '../uxp.config';

// Build the real UXP renderer with the launch-environment adapter exercised by
// this fixture. No pre-existing hybrid bundle or macOS native binaries required.
// The native module itself is mocked by fixture.require below.
const built = await build({
  mode: 'production',
  logLevel: 'silent',
  resolve: {
    alias: {
      '@launch-environment': resolve('src/connection/native-environment.ts'),
    },
  },
  build: { write: false },
});
const outputs = Array.isArray(built) ? built : [built];
const panelChunk = outputs
  .flatMap((result) => ('output' in result ? result.output : []))
  .find((item) => item.type === 'chunk' && item.fileName === 'panel.js');
if (panelChunk?.type !== 'chunk')
  throw new Error('Panel test bundle was not generated.');
const bundle = panelChunk.code;
type Panel = { create(root: HTMLElement): void; destroy(): void };
function fixture(
  fetcher?: typeof fetch,
  launchEndpoints: Record<string, string> = {},
) {
  const window = new Window();
  const document = window.document;
  // Make the main browser-template shortcuts unavailable during the test.
  const create = document.createElement.bind(document);
  document.createElement = ((tag: string) => {
    if (tag === 'template')
      throw new Error('UXP does not provide browser templates');
    return create(tag);
  }) as typeof document.createElement;
  let panel!: Panel;
  const exported: string[] = [];
  const metadata = new Map<string, string>();
  let selectedSequenceIds = ['seq-1'];
  let metadataFailure = false;
  let metadataCalls = 0;
  class XMPMeta {
    values: Record<string, string>;
    constructor(value = '{}') {
      this.values = JSON.parse(value);
    }
    getProperty(_ns: string, field: string) {
      return field in this.values ? { value: this.values[field] } : undefined;
    }
    doesPropertyExist(_ns: string, field: string) {
      return field in this.values;
    }
    setProperty(_ns: string, field: string, value: string) {
      this.values[field] = value;
    }
    serialize() {
      return JSON.stringify(this.values);
    }
  }
  let project: unknown = {
    lockedAccess: (callback: () => void) => callback(),
    executeTransaction: (
      callback: (compound: { addAction(action: () => void): void }) => void,
    ) => {
      if (metadataFailure) return false;
      callback({ addAction: (action) => action() });
      return true;
    },
    name: 'Test.prproj',
    guid: { toString: () => 'test-guid' },
    path: '/test/Test.prproj',
    getActiveSequence: async () => ({
      name: 'Cut 01',
      guid: { toString: () => 'seq-1' },
    }),
    getSequences: async () =>
      ['seq-1', 'seq-2'].map((id, index) => ({
        name: `Cut 0${index + 1}`,
        getProjectItem: async () => ({ getId: () => id }),
        guid: { toString: () => id },
        getEndTime: async () => ({ ticks: '2540160000000' }),
        getInPoint: async () => ({ ticks: '0' }),
        getOutPoint: async () => ({ ticks: '2540160000000' }),
        getTimebase: async () => '10584000000',
        getFrameSize: async () => ({ width: 1920, height: 1080 }),
      })),
  };
  let failure = false;
  let calls = 0;
  let saved: string | null = null;
  runInNewContext(bundle, {
    document,
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    Headers,
    AbortController,
    WebSocket,
    fetch: fetcher,
    require(id: string) {
      if (id === 'buck5-environment.uxpaddon')
        return Promise.resolve({
          readLaunchEnvironment: () => ({
            BUCK_PROJECT: 'project name',
            BUCK_PROJECT_ID: 'project',
            ...launchEndpoints,
          }),
        });
      if (id === 'uxp')
        return {
          xmp: { XMPMeta },
          storage: {
            localFileSystem: {
              getFileForOpening: async () => ({
                nativePath: '/preset/review.epr',
                name: 'review.epr',
                getMetadata: async () => ({ size: 100 }),
              }),
              getEntryWithUrl: async (url: string) => ({
                nativePath: decodeURIComponent(url.replace(/^file:\/\//, '')),
                getEntries: async () => [
                  ...[
                    'Production',
                    'edits',
                    'Group',
                    'edit name',
                    'task name',
                    'ppro',
                    'render',
                  ].map((name) => ({
                    name,
                    nativePath: name,
                    isFile: false,
                    getMetadata: async () => ({ size: 0 }),
                  })),
                  ...exported.map((path) => ({
                    nativePath: path,
                    name: path.split('/').pop(),
                    getMetadata: async () => ({ size: 800 }),
                  })),
                ],
              }),
              getFolder: async () => ({
                nativePath: '/exports',
                getEntries: async () =>
                  exported.map((path) => ({
                    nativePath: path,
                    name: path.split('/').pop(),
                    getMetadata: async () => ({ size: 800 }),
                  })),
              }),
              getDataFolder: async () => ({
                getEntry: async (name: string) => {
                  if (name !== 'connection.json')
                    throw new Error('No folder saved');
                  if (saved === null) throw new Error('No settings saved');
                  return { read: async () => saved };
                },
                createFile: async () => ({
                  write: async (text: string) => {
                    saved = text;
                  },
                }),
              }),
            },
          },
          entrypoints: {
            setup(value: { panels: Record<string, Panel> }) {
              panel = value.panels[config.panel.id];
            },
          },
        };
      if (id === 'premierepro')
        return {
          ProjectConverter: {
            exportAsOpenTimelineIO: async () => {
              throw new Error('UI validation must not export');
            },
          },
          ProjectUtils: {
            getSelection: async () => ({
              getItems: async () =>
                selectedSequenceIds.map((id) => ({ getId: () => id })),
            }),
          },
          Metadata: {
            addPropertyToProjectMetadataSchema: async () => {
              metadataCalls++;
              if (metadataFailure) throw new Error('Metadata unavailable');
              return true;
            },
            getProjectMetadata: async (item: { getId(): string }) => {
              const id = item.getId();
              metadataCalls++;
              if (metadataFailure) throw new Error('Metadata unavailable');
              return metadata.get(id) ?? '{}';
            },
            createSetProjectMetadataAction:
              (item: { getId(): string }, value: string) => () => {
                const id = item.getId();
                metadataCalls++;
                metadata.set(id, value);
              },
          },
          Constants: {
            MetadataType: { TEXT: 2 },
            ExportType: { IMMEDIATELY: 'immediate' },
          },
          EncoderManager: {
            getExportFileExtension: async () => '.mp4',
            getManager: () => ({
              isAMEInstalled: true,
              exportSequence: async (
                _sequence: unknown,
                _type: unknown,
                path: string,
              ) => {
                exported.push(path);
                return true;
              },
            }),
          },
          Project: {
            async getActiveProject() {
              calls++;
              if (failure) throw new Error('Host unavailable');
              return project;
            },
          },
        };
      throw new Error(`Unexpected native dependency: ${id}`);
    },
  });
  return {
    window,
    document,
    panel,
    metadata,
    selectSequences(ids: string[]) {
      selectedSequenceIds = ids;
    },
    get metadataCalls() {
      return metadataCalls;
    },
    failMetadata(value: boolean) {
      metadataFailure = value;
    },
    get calls() {
      return calls;
    },
    setProject(value: unknown) {
      project = value;
    },
    fail(value: boolean) {
      failure = value;
    },
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
describe('production UXP bundle', () => {
  test('connection controls persist settings, verify service readiness, and clear profile on disconnect', async () => {
    const rehearsalReplies: Record<
      string,
      {
        title?: string;
        workfileContext?: object;
        value?: { children: unknown[] }[];
        result?: { status: string };
        context?: { comment: string };
      }
    > = {};
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request, server) {
        if (server.upgrade(request)) return;
        return new Response('upgrade', { status: 400 });
      },
      websocket: {
        message(ws, data) {
          const message = JSON.parse(String(data));
          if (message.name) {
            ws.send('WELCOME');
            ws.send(
              message.room === '_tools_host' ? 'ROOM_NOT_READY' : 'ROOM_READY',
            );
            if (message.room !== '_tools_host') {
              for (const name of ['configuration', 'context', 'publish_items'])
                ws.send(
                  JSON.stringify({
                    room: message.room,
                    message: `${name}_request`,
                  }),
                );
            }
          }
          if (
            message.room !== '_tools_host' &&
            message.message?.endsWith('_response')
          ) {
            rehearsalReplies[message.message] = message.payload;
            if (message.message === 'publish_items_response')
              ws.send(
                JSON.stringify({
                  room: message.room,
                  message: 'publish_request',
                  payload: {
                    item: message.payload.value[0].children[0].id,
                    phase: 'validating',
                    context: { comment: 'round trip' },
                  },
                }),
              );
          }
          if (message.command === 'Query')
            ws.send(
              JSON.stringify({
                room: message.room,
                message: 'query_response',
                payload: { names: ['buck5'] },
              }),
            );
        },
      },
    });
    const context = Object.fromEntries(
      ['project', 'sequence', 'edit', 'task'].map((type) => [
        type,
        {
          _key: type,
          type: type[0].toUpperCase() + type.slice(1),
          data: { name: `${type} name` },
        },
      ]),
    );
    let hierarchyCalls = 0;
    let hierarchyFailure = false;
    let templateCalls = 0;
    const f = fixture(
      (async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === '/templates/format') {
          templateCalls++;
          return new Response(
            JSON.stringify({ detail: 'Edit templates unavailable' }),
            { status: 404, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (path === '/advanced/traverse/project') {
          hierarchyCalls++;
          if (hierarchyFailure) throw new Error('Editorial service offline');
        }
        if (
          path === '/advanced/traverse/edit' ||
          path === '/advanced/traverse/edit-2'
        )
          throw new Error('Unexpected per-Edit Task request');
        const data =
          path === '/advanced/traverse/project'
            ? [
                {
                  editKey: 'edit',
                  editName: 'edit name',
                  editGroup: [
                    { editGroupKey: 'group', editGroupName: 'Group' },
                  ],
                  tasks: [{ taskKey: 'task', taskName: 'task name' }],
                },
                {
                  editKey: 'edit-2',
                  editName: 'Another edit',
                  editGroup: [
                    { editGroupKey: 'group', editGroupName: 'Group' },
                  ],
                  tasks: [],
                },
              ]
            : path === '/advanced/traverse/edit'
              ? [context.task]
              : path === '/advanced/traverse/task'
                ? []
                : path === '/advanced/traverse/edit-2'
                  ? []
                  : path === '/status'
                    ? { backend: { host: 'fixture' } }
                    : path === '/projects'
                      ? [context.project]
                      : path === '/templates/resolve'
                        ? { output: context }
                        : path.includes('/path/')
                          ? Object.values(context)
                          : path.endsWith('/sequences')
                            ? [context.sequence]
                            : path.endsWith('/shots')
                              ? [context.edit]
                              : path.endsWith('/tasks')
                                ? [context.task]
                                : {
                                    user: {
                                      _key: 'fixture',
                                      data: { name: 'UXP test user' },
                                    },
                                  };
        return new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
      {
        BUCK5_DAEMON_HOST: 'http://localhost:12345',
        BUCK5_BRIDGE_URL: `ws://localhost:${server.port}`,
      },
    );
    f.failMetadata(true);
    const root = f.document.body as unknown as HTMLElement;
    const waitFor = async (text: string) => {
      for (let i = 0; i < 100 && !root.textContent?.includes(text); i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(root.textContent).toContain(text);
    };
    try {
      f.panel.create(root);
      await settle();
      expect(root.textContent).not.toContain('Active project');
      expect(
        f.document.querySelector('input[aria-label="BUCK5 API address"]'),
      ).toBeNull();
      [...f.document.querySelectorAll('button')]
        .find((item) => item.textContent === 'Advanced / Diagnostics')
        ?.click();
      const button = (text: string) => {
        const result = [
          ...f.document.querySelectorAll('button, [role="button"]'),
        ].find(
          (item) =>
            item.textContent === text ||
            item.getAttribute('aria-label') === text,
        );
        if (!result) throw new Error(`Missing ${text}`);
        return result as unknown as HTMLButtonElement;
      };
      await waitFor('Connected to BUCK5 Desktop.');
      expect(root.textContent).toContain('UXP test user');
      expect(f.document.querySelector('[title="Tools ready"]')).not.toBeNull();
      await waitFor('Sequence assignments');
      const refreshIcon = button('Refresh selected sequences').querySelector(
        'svg',
      );
      expect(refreshIcon?.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(refreshIcon?.querySelectorAll('path').length).toBe(4);
      // UXP renders currentColor strokes black; icons carry a theme hex.
      expect(refreshIcon?.getAttribute('stroke')).toBe('#9a9a9a');
      expect(button('Full Sequence').getAttribute('aria-pressed')).toBe('true');
      button('In and out').click();
      await settle();
      expect(button('In and out').getAttribute('aria-pressed')).toBe('true');
      expect(button('Full Sequence').getAttribute('aria-pressed')).toBe(
        'false',
      );
      expect(root.textContent).toContain('OTIO contains the full timeline');
      button('Full Sequence').click();
      await settle();

      const autoStart = f.document.querySelector(
        'input[aria-label="Start render queue in Media Encoder"]',
      ) as unknown as HTMLInputElement;
      expect(autoStart.checked).toBe(false);
      autoStart.checked = true;
      autoStart.dispatchEvent(new f.window.Event('change') as unknown as Event);
      await settle();
      expect(root.textContent).toContain('including other waiting jobs');

      expect(root.textContent).toContain('project name');
      expect(root.textContent).toContain('Test.prproj');
      expect(root.textContent).not.toContain('Publisher · export preview');
      expect(
        f.document.querySelector(
          'input[aria-label="Publish multiple sequences"]',
        ),
      ).toBeNull();
      expect(hierarchyCalls).toBe(1);
      expect(root.textContent).toContain('Could not restore sequence metadata');
      f.failMetadata(false);
      // Bulk Edit/Task and destination checks were removed; rows are set directly.
      expect(
        f.document.querySelector('select[aria-label="Publisher Bulk Edit"]'),
      ).toBeNull();
      expect(root.textContent).not.toContain('Apply to all selected sequences');
      expect(root.textContent).not.toContain('Check destinations');
      expect(root.textContent).not.toContain('Needs destination check');
      const row = (field: 'Edit' | 'Task', sequence: string) =>
        f.document.querySelector(
          `select[aria-label="${field} for ${sequence}"]`,
        ) as unknown as HTMLSelectElement;
      const assign = async (
        field: 'Edit' | 'Task',
        sequence: string,
        value: string,
      ) => {
        const element = row(field, sequence);
        element.value = value;
        element.dispatchEvent(new f.window.Event('change') as unknown as Event);
        await settle();
      };
      await assign('Edit', 'Cut 01', 'edit');
      await assign('Task', 'Cut 01', 'task');
      const rowTask = row('Task', 'Cut 01');
      expect(rowTask.value).toBe('task');
      expect(f.metadataCalls).toBeGreaterThan(0);
      expect(f.metadata.get('seq-1')).toContain('Buck5EditKey');
      expect(f.metadata.get('seq-1')).toContain('task');
      expect(hierarchyCalls).toBe(1);
      f.failMetadata(true);
      await assign('Edit', 'Cut 01', 'edit-2');
      expect(rowTask.value).toBe('');
      expect(root.textContent).toContain('Could not save sequence metadata');
      expect(f.metadataCalls).toBeGreaterThan(0);
      expect(hierarchyCalls).toBe(1);
      f.failMetadata(false);
      await assign('Edit', 'Cut 01', 'edit');
      await assign('Task', 'Cut 01', 'task');
      expect(rowTask.value).toBe('task');
      expect(templateCalls).toBe(0);
      expect(button('Rehearse in Desktop').disabled).toBe(true);
      button('Advanced export settings').click();
      button('Browse MOV preset').click();
      await settle();
      expect(button('Rehearse in Desktop').disabled).toBe(false);
      expect(
        f.document.querySelector('input[aria-label="Find sequences"]'),
      ).toBeNull();
      expect(
        f.document.querySelector('input[aria-label^="Export sequence"]'),
      ).toBeNull();
      f.selectSequences(['seq-1', 'seq-2', 'non-sequence-clip']);
      button('Refresh selected sequences').click();
      await waitFor('2 sequence(s) selected');
      expect(button('Rehearse in Desktop').disabled).toBe(true);
      await assign('Edit', 'Cut 02', 'edit');
      await assign('Task', 'Cut 02', 'task');
      expect(row('Task', 'Cut 02').value).toBe('task');
      expect(button('Rehearse in Desktop').disabled).toBe(false);
      expect(hierarchyCalls).toBe(2);
      const beforeFailure = f.metadata.get('seq-1');
      hierarchyFailure = true;
      button('Refresh selected sequences').click();
      await waitFor('Editorial data could not be loaded');
      expect(f.metadata.get('seq-1')).toBe(beforeFailure);
      expect(button('Rehearse in Desktop').disabled).toBe(true);
      hierarchyFailure = false;
      button('Refresh selected sequences').click();
      await settle();
      await waitFor(
        'Editorial data loaded. Review the Edit and Task for each sequence.',
      );
      expect(rowTask.value).toBe('task');
      expect(f.metadataCalls).toBeGreaterThan(0);
      expect(hierarchyCalls).toBe(4);
      button('Disconnect').click();
      expect(root.textContent).not.toContain('UXP test user');
      expect(f.document.querySelector('[title="Tools ready"]')).toBeNull();
      f.panel.destroy();
      f.panel.create(root);
      await waitFor('Connected as UXP test user');
      await settle();
      await waitFor(
        'Editorial data loaded. Review the Edit and Task for each sequence.',
      );
      expect(row('Task', 'Cut 01').value).toBe('task');
      expect(f.metadataCalls).toBeGreaterThan(0);
      expect(hierarchyCalls).toBe(5);
      f.selectSequences(['non-sequence-clip']);
      button('Refresh selected sequences').click();
      await waitFor('0 sequence(s) selected');
      expect(root.textContent).toContain('Select sequences in Premiere');
      expect(row('Task', 'Cut 01')).toBeNull();

      button('Advanced / Diagnostics').click();
      expect(
        (
          f.document.querySelector(
            'input[aria-label="BUCK5 bridge address"]',
          ) as unknown as HTMLInputElement
        ).value,
      ).toBe(`ws://localhost:${server.port}`);
    } finally {
      f.panel.destroy();
      server.stop(true);
      await f.window.happyDOM.close();
    }
  });
  test('compact disconnected shell mounts once and toggles recovery controls', async () => {
    const f = fixture();
    const root = f.document.body as unknown as HTMLElement;
    f.panel.create(root);
    f.panel.create(root);
    await settle();
    expect(f.calls).toBe(0);
    expect(root.textContent).not.toContain('Active project');
    expect(root.textContent).not.toContain('Workfiles');
    const advanced = [...f.document.querySelectorAll('button')].find(
      (item) => item.textContent === 'Advanced / Diagnostics',
    );
    advanced?.click();
    expect(
      f.document.querySelector('input[aria-label="BUCK5 API address"]'),
    ).not.toBeNull();
    advanced?.click();
    expect(
      f.document.querySelector('input[aria-label="BUCK5 API address"]'),
    ).toBeNull();
    f.panel.destroy();
    f.panel.destroy();
    expect(root.childNodes.length).toBe(0);
    f.panel.create(root);
    await settle();
    expect(root.textContent).toContain('Advanced / Diagnostics');
    f.panel.destroy();
    await f.window.happyDOM.close();
  });
});
