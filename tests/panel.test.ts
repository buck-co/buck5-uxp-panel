import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { build } from 'vite';
import { addonName, reviewProtocol } from '../src/connection/native-addon';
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
  let rejectModal = () => {};
  let resolveModal = () => {};
  let modalFailure = false;
  let presetRequests = 0;
  document.createElement = ((tag: string) => {
    if (tag === 'template')
      throw new Error('UXP does not provide browser templates');
    const node = create(tag);
    if (tag === 'dialog') {
      Object.assign(node, {
        uxpShowModal: (options: { size: { width: number } }) => {
          expect(options.size.width).toBe(820);
          if (modalFailure) throw new Error('Window unavailable');
          return new Promise<void>((resolve, reject) => {
            resolveModal = resolve;
            rejectModal = () => reject(new Error('Native title bar close'));
          });
        },
      });
    }
    return node;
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
    save: async () => true,
    name: 'Test_v001.prproj',
    guid: { toString: () => 'test-guid' },
    path: '/test/Test_v001.prproj',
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
      if (id === addonName)
        return Promise.resolve({
          reviewProtocol,
          reviewJob: (action: string) => {
            expect(action).toBe('check');
            return 1;
          },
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
              getFileForOpening: async (options: unknown) => {
                expect(document.querySelector('dialog')).toBeNull();
                expect(options).toEqual({
                  types: ['epr'],
                  allowMultiple: false,
                });
                presetRequests++;
                if (presetRequests === 1) return null;
                return {
                  nativePath: '/presets/BUCK_Prores4444.epr',
                  name: 'BUCK_Prores4444.epr',
                  getMetadata: async () => ({ size: 2048 }),
                };
              },
              getEntryWithUrl: async (url: string) => ({
                nativePath: decodeURIComponent(url.replace(/^file:\/\//, '')),
                getEntries: async () => [
                  ...[
                    'Production',
                    'edits',
                    'Group',
                    'edit name',
                    'task name',
                    'conform',
                    'ppro',
                    'render',
                  ].map((name) => ({
                    name,
                    nativePath: name,
                    isFile: false,
                    getMetadata: async () => ({ size: 0 }),
                  })),
                  {
                    name: 'BUCK_Prores422HQ_Stereo.epr',
                    nativePath: '/preset/BUCK_Prores422HQ_Stereo.epr',
                    getMetadata: async () => ({ size: 100 }),
                  },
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
    rejectModal: () => rejectModal(),
    resolveModal: () => resolveModal(),
    failModal(value: boolean) {
      modalFailure = value;
    },
    get presetRequests() {
      return presetRequests;
    },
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
    let conformVersion = 'v009';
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
                  tasks: [
                    { taskKey: 'task', taskName: 'task name' },
                    { taskKey: 'conform', taskName: 'conform' },
                  ],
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
              : path === '/advanced/traverse/conform'
                ? [{ data: { name: conformVersion } }]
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
      button('Advanced / Diagnostics').click();
      await waitFor('Connected to BUCK5 Desktop.');
      await waitFor('BUCK FFmpeg 8.1.2 · Tools available');
      expect(root.textContent).toContain('UXP test user');
      expect(f.document.querySelector('[title="Tools ready"]')).not.toBeNull();
      await waitFor('Set up sequences');
      expect(f.document.querySelector('.publish-heading')?.textContent).toBe(
        'Publish',
      );
      expect(f.document.querySelector('.tool-strip')).toBeNull();
      for (const tool of ['Open', 'Save', 'Load'])
        expect(root.textContent).not.toContain(`${tool} ↗`);
      const refreshIcon = button('Refresh selected sequences').querySelector(
        'svg',
      );
      expect(refreshIcon?.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(refreshIcon?.querySelectorAll('path').length).toBe(4);
      // UXP renders currentColor strokes black; icons carry a theme hex.
      expect(refreshIcon?.getAttribute('width')).toBe('16');
      expect(refreshIcon?.getAttribute('stroke')).toBe('#c8c8c8');
      for (const path of refreshIcon?.querySelectorAll('path') ?? [])
        expect(path.getAttribute('stroke')).toBe('#c8c8c8');
      expect(root.textContent).toContain('Could not restore sequence metadata');
      expect(root.textContent).toContain('Test_v001.prproj');
      expect(root.textContent).toContain('project name');
      expect(button('Export to server').getAttribute('aria-disabled')).toBe(
        'true',
      );
      button('Set up sequences').click();
      await waitFor('Full Sequence');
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
      expect(autoStart.checked).toBe(true);
      expect(root.textContent).toContain('Starts the entire AME queue');
      expect(root.textContent).not.toContain('Publish to Aquarium');
      expect(root.textContent).not.toContain('Rehearsal');
      autoStart.checked = false;
      autoStart.dispatchEvent(new f.window.Event('change') as unknown as Event);
      expect(root.textContent).toContain('Start AME manually');
      autoStart.checked = true;
      autoStart.dispatchEvent(new f.window.Event('change') as unknown as Event);
      await settle();
      expect(root.textContent).toContain('including other waiting jobs');

      expect(hierarchyCalls).toBe(1);
      f.failMetadata(false);
      const row = (field: 'Creative' | 'Edit' | 'Task', sequence: string) =>
        f.document.querySelector(
          `select[aria-label="${field} for ${sequence}"]`,
        ) as unknown as HTMLSelectElement;
      const assign = async (
        field: 'Creative' | 'Edit' | 'Task',
        sequence: string,
        value: string,
      ) => {
        const element = row(field, sequence);
        element.value = value;
        element.dispatchEvent(new f.window.Event('change') as unknown as Event);
        await settle();
      };
      // Edit stays disabled until a Creative is chosen.
      expect(row('Edit', 'Cut 01').disabled).toBe(true);
      await assign('Creative', 'Cut 01', 'group');
      expect(row('Edit', 'Cut 01').disabled).toBe(false);
      await assign('Edit', 'Cut 01', 'edit');
      await assign('Task', 'Cut 01', 'task');
      await waitFor('Group_edit name_task name_v002');
      expect(f.metadata.has('seq-1')).toBe(false);
      button('Cancel').click();
      expect(button('Export to server').getAttribute('aria-disabled')).toBe(
        'true',
      );
      button('Set up sequences').click();
      expect(row('Task', 'Cut 01').disabled).toBe(true);
      await assign('Creative', 'Cut 01', 'group');
      await assign('Edit', 'Cut 01', 'edit');
      await assign('Task', 'Cut 01', 'task');
      await waitFor('Group_edit name_task name_v002');
      button('Sequence ProRes 4444').click();
      const alpha = f.document.querySelector(
        'input[aria-label="Sequence Alpha"]',
      ) as unknown as HTMLInputElement;
      expect(alpha.disabled).toBe(false);
      button('Sequence ProRes 422 HQ').click();
      expect(alpha.disabled).toBe(true);
      button('Use batch').click();
      f.failMetadata(true);
      button('Save mappings').click();
      await waitFor('Metadata unavailable');
      f.failMetadata(false);
      button('Save mappings').click();
      await waitFor('Ready for review');
      expect(f.metadata.get('seq-1')).toContain('Buck5CreativeKey');
      expect(f.metadata.get('seq-1')).toContain('Buck5EditKey');
      expect(f.metadata.get('seq-1')).toContain('task');
      expect(templateCalls).toBe(0);
      expect(button('Export to server').getAttribute('aria-disabled')).toBe(
        'false',
      );
      expect(root.textContent).toContain('Group_edit name_task name_v002');
      const entry = button('Edit mapping for Cut 01');
      expect(entry.tagName).toBe('DIV');
      expect(entry.querySelector('.sequence-name')?.textContent).toBe('Cut 01');
      expect(entry.querySelector('.output-name')?.textContent).toBe(
        'Group_edit name_task name_v002.mov',
      );
      expect(entry.querySelector('.sequence-codec')?.textContent).toBe(
        'ProRes 422 HQ',
      );
      expect(entry.querySelectorAll('.sequence-line').length).toBe(2);
      expect(root.textContent).not.toContain('Locate preset');
      f.failModal(true);
      button('Edit mappings').click();
      await waitFor('Window unavailable');
      expect(f.document.querySelector('dialog')).toBeNull();
      f.failModal(false);
      for (const close of ['reject', 'resolve', 'event', 'escape']) {
        button('Edit mappings').click();
        await settle();
        expect(f.document.querySelectorAll('dialog').length).toBe(1);
        expect(
          button('Set up Cut 01').querySelector('.choice-name')?.textContent,
        ).toBe('Cut 01');
        button('Sequence ProRes 4444').click();
        expect(root.textContent).not.toContain('Locate preset');
        if (close === 'reject') f.rejectModal();
        else if (close === 'resolve') f.resolveModal();
        else
          f.document
            .querySelector('dialog')
            ?.dispatchEvent(
              new f.window.Event(close === 'event' ? 'close' : 'cancel'),
            );
        await settle();
        expect(f.document.querySelector('dialog')).toBeNull();
        expect(button('Export to server').getAttribute('aria-disabled')).toBe(
          'false',
        );
        expect(entry.querySelector('.sequence-codec')?.textContent).toBe(
          'ProRes 422 HQ',
        );
      }
      entry.dispatchEvent(
        new f.window.KeyboardEvent('keydown', {
          key: 'Enter',
        }) as unknown as Event,
      );
      await settle();
      button('Sequence ProRes 4444').click();
      button('Save mappings').click();
      await waitFor('Locate preset');
      expect(f.document.querySelector('dialog')).toBeNull();
      button('Locate preset').click();
      await settle();
      expect(f.presetRequests).toBe(1);
      button('Edit mappings').click();
      await settle();
      expect(f.document.querySelector('dialog')).not.toBeNull();
      button('Cancel').click();
      button('Locate preset').click();
      await waitFor('Ready for review');
      expect(f.presetRequests).toBe(2);
      expect(entry.querySelector('.sequence-codec')?.textContent).toBe(
        'ProRes 4444',
      );
      f.selectSequences(['seq-1', 'seq-2', 'non-sequence-clip']);
      button('Refresh selected sequences').click();
      await waitFor('2 selected sequences');
      await settle();
      expect(root.textContent).toContain('4 required · 2 optional');
      expect(button('Export to server').getAttribute('aria-disabled')).toBe(
        'true',
      );
      button('Set up sequences').click();
      await waitFor('Group_edit name_task name_v002.mov');
      await assign('Creative', 'Cut 02', 'group');
      await assign('Edit', 'Cut 02', 'edit');
      await assign('Task', 'Cut 02', 'task');
      await waitFor('Duplicate destination');
      expect(button('Save mappings').getAttribute('aria-disabled')).toBe(
        'true',
      );
      await assign('Task', 'Cut 02', 'conform');
      const batchInput = () =>
        f.document.querySelector(
          'input[aria-label="Batch version"]',
        ) as unknown as HTMLInputElement;
      const toggleOverride = () => {
        const toggle = f.document.querySelector(
          'input[aria-label="Override version"]',
        ) as unknown as HTMLInputElement;
        toggle.checked = !toggle.checked;
        toggle.dispatchEvent(new f.window.Event('change') as unknown as Event);
      };
      const typeVersion = (value: string) => {
        const input = batchInput();
        input.value = value;
        input.dispatchEvent(new f.window.Event('input') as unknown as Event);
      };
      await waitFor('Group_edit name_conform_v010.mov');
      for (const [cut, task] of [
        ['Cut 01', 'task name'],
        ['Cut 02', 'conform'],
      ]) {
        const row = button(`Edit mapping for ${cut}`);
        expect(row.querySelector('.output-name')?.textContent).toBe(
          `Group_edit name_${task}_v010.mov`,
        );
      }
      expect(batchInput().disabled).toBe(true);
      expect(batchInput().value).toBe('v010');
      toggleOverride();
      expect(batchInput().disabled).toBe(false);
      typeVersion('9');
      expect(root.textContent).toContain('Choose v010 or higher');
      expect(button('Save mappings').getAttribute('aria-disabled')).toBe(
        'true',
      );
      typeVersion('v020');
      await waitFor('Group_edit name_conform_v020.mov');
      expect(root.textContent).toContain('Group_edit name_task name_v020.mov');
      // A new Aquarium Version appeared while the setup window was open.
      conformVersion = 'v020';
      button('Save mappings').click();
      await waitFor('Choose v021 or higher');
      expect(f.metadata.has('seq-2')).toBe(false);
      expect(batchInput().value).toBe('v020');
      typeVersion('25');
      button('Save mappings').click();
      await waitFor('Ready for review');
      expect(f.document.querySelector('dialog')).toBeNull();
      expect(batchInput().value).toBe('25');
      expect(root.textContent).toContain('Group_edit name_conform_v025.mov');
      typeVersion('');
      expect(button('Export to server').getAttribute('aria-disabled')).toBe(
        'true',
      );
      typeVersion('030');
      expect(button('Export to server').getAttribute('aria-disabled')).toBe(
        'false',
      );
      expect(root.textContent).toContain('Group_edit name_task name_v030.mov');
      expect(root.textContent).toContain('Group_edit name_conform_v030.mov');
      button('Edit mappings').click();
      typeVersion('31');
      button('Cancel').click();
      expect(batchInput().value).toBe('030');
      toggleOverride();
      expect(batchInput().value).toBe('v021');
      await waitFor('Group_edit name_conform_v021.mov');
      button('Edit mappings').click();
      for (const [cut, task, codec] of [
        ['Cut 01', 'task name', '4444'],
        ['Cut 02', 'conform', '422 HQ'],
      ]) {
        const dockRow = button(`Edit mapping for ${cut}`);
        expect(dockRow.querySelector('.sequence-name')?.textContent).toBe(cut);
        const output = `Group_edit name_${task}_v021.mov`;
        expect(dockRow.querySelector('.output-name')?.textContent).toBe(output);
        expect(dockRow.querySelector('.sequence-codec')?.textContent).toBe(
          `ProRes ${codec}`,
        );
        button(`Set up ${cut}`).click();
        expect(
          f.document.querySelector('.destination .output-name')?.textContent,
        ).toBe(output);
      }
      await assign('Edit', 'Cut 02', 'edit-2');
      expect(row('Task', 'Cut 02').value).toBe('');
      button('Cancel').click();
      const beforeFailure = f.metadata.get('seq-1');
      hierarchyFailure = true;
      button('Refresh selected sequences').click();
      await waitFor('Editorial data could not be loaded');
      expect(f.metadata.get('seq-1')).toBe(beforeFailure);
      expect(button('Export to server').getAttribute('aria-disabled')).toBe(
        'true',
      );
      hierarchyFailure = false;
      button('Refresh selected sequences').click();
      await waitFor('Group_edit name_task name_v021');
      await settle();
      button('Disconnect').click();
      expect(root.textContent).not.toContain('UXP test user');
      expect(f.document.querySelector('[title="Tools ready"]')).toBeNull();
      f.panel.destroy();
      f.panel.create(root);
      await waitFor('Group_edit name_task name_v021');
      expect(f.metadataCalls).toBeGreaterThan(0);
      f.selectSequences(['non-sequence-clip']);
      button('Refresh selected sequences').click();
      await waitFor('0 selected sequences');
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
    const advanced = [...f.document.querySelectorAll('div')].find(
      (item) => item.getAttribute('aria-label') === 'Advanced / Diagnostics',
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
