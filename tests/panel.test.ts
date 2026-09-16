import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import config from '../uxp.config';

const bundle = readFileSync('dist/panel.js', 'utf8');
type Panel = { create(root: HTMLElement): void; destroy(): void };
function fixture(fetcher?: typeof fetch) {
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
  let project: unknown = {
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
          }),
        });
      if (id === 'uxp')
        return {
          storage: {
            localFileSystem: {
              getFileForOpening: async () => ({
                nativePath: '/preset/review.epr',
                name: 'review.epr',
                getMetadata: async () => ({ size: 100 }),
              }),
              getEntryWithUrl: async (url: string) => ({
                nativePath: decodeURIComponent(url.replace(/^file:\/\//, '')),
                getEntries: async () =>
                  exported.map((path) => ({
                    nativePath: path,
                    name: path.split('/').pop(),
                    getMetadata: async () => ({ size: 800 }),
                  })),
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
          Constants: { ExportType: { IMMEDIATELY: 'immediate' } },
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
    const f = fixture((async (url, init) => {
      const path = new URL(String(url)).pathname;
      const data =
        path === '/advanced/traverse/project'
          ? [
              context.edit,
              {
                ...context.edit,
                _key: 'edit-2',
                data: { name: 'Another edit' },
              },
            ]
          : path === '/advanced/traverse/edit'
            ? [context.task]
            : path === '/advanced/traverse/edit-2'
              ? []
              : path === '/templates/format'
                ? {
                    templateName: 'dcc_shot_movie_render',
                    output: `/exports/legacy_v${JSON.parse(String(init?.body)).data.version}/legacy.mp4`,
                  }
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
    }) as typeof fetch);
    const root = f.document.body as unknown as HTMLElement;
    const waitFor = async (text: string) => {
      for (let i = 0; i < 100 && !root.textContent?.includes(text); i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(root.textContent).toContain(text);
    };
    try {
      f.panel.create(root);
      await settle();
      const fields = f.document.querySelectorAll('input');
      fields[0].value = 'http://localhost:12345';
      fields[0].dispatchEvent(new f.window.Event('input'));
      fields[1].value = `ws://localhost:${server.port}`;
      fields[1].dispatchEvent(new f.window.Event('input'));
      const button = (text: string) => {
        const result = [...f.document.querySelectorAll('button')].find(
          (item) => item.textContent === text,
        );
        if (!result) throw new Error(`Missing ${text}`);
        return result;
      };
      button('Connect').click();
      await waitFor('Connected to BUCK5 Desktop.');
      expect(root.textContent).toContain('UXP test user');
      expect(root.textContent).toContain('Tools ✓');
      await waitFor('Choose an Edit and task.');
      const select = async (label: string, value: string) => {
        const element = f.document.querySelector(
          `select[aria-label="Publisher ${label}"]`,
        );
        if (!element) throw new Error(`Missing ${label}`);
        (element as unknown as HTMLSelectElement).value = value;
        element.dispatchEvent(new f.window.Event('change'));
        await settle();
      };
      const production = f.document.querySelector(
        'input[aria-label="Publisher Production"]',
      ) as unknown as HTMLInputElement;
      expect(production.value).toBe('project name');
      expect(production.readOnly).toBe(true);
      expect(
        f.document.querySelector('select[aria-label="Publisher Shot"]'),
      ).toBeNull();
      expect(
        f.document.querySelector('select[aria-label="Publisher BUCK seq."]'),
      ).toBeNull();
      await select('Edit', 'edit');
      await select('Task', 'task');
      expect(root.textContent).toContain('1920 × 1080');
      button('Choose preset').click();
      await waitFor('Preset: review.epr');
      button('Choose test folder').click();
      await waitFor('Test folder: /exports');
      button('Resolve output path').click();
      await waitFor('BUCK5 output resolved as version 1');
      button('Test export').click();
      await waitFor(
        'Premiere returned success; output found: /exports/edit name_task name_v001/edit name_task name_v001.mp4',
      );
      button('Choose media root').click();
      await waitFor('Project folder for media checks: /exports');
      await select('Edit', 'edit-2');
      expect(
        f.document.querySelectorAll(
          'select[aria-label="Publisher Task"] option',
        ),
      ).toHaveLength(1);
      expect(button('Test export').disabled).toBe(true);
      expect(button('Rehearse in Desktop').disabled).toBe(false);
      const multiple = f.document.querySelector(
        'input[aria-label="Publish multiple sequences"]',
      );
      if (!multiple) throw new Error('Missing multiple sequence control');
      (multiple as unknown as HTMLInputElement).checked = true;
      multiple.dispatchEvent(new f.window.Event('change'));
      await settle();
      const second = f.document.querySelector(
        'input[aria-label="Export sequence Cut 02 [seq-2]"]',
      );
      if (!second) throw new Error('Missing second sequence');
      (second as unknown as HTMLInputElement).checked = true;
      second.dispatchEvent(new f.window.Event('change'));
      await waitFor('2 sequence(s) selected');
      button('Rehearse in Desktop').click();
      await waitFor('selection: Selected full timeline');
      expect(rehearsalReplies.configuration_response.title).toContain(
        'local files only',
      );
      expect(rehearsalReplies.context_response.workfileContext).toEqual({});
      expect(
        rehearsalReplies.publish_items_response.value?.[0]?.children,
      ).toHaveLength(7);
      expect(rehearsalReplies.publish_items_response.value).toHaveLength(2);
      expect(rehearsalReplies.publish_response.result?.status).toBe('success');
      expect(rehearsalReplies.publish_response.context?.comment).toBe(
        'round trip',
      );
      button('Disconnect').click();
      expect(root.textContent).not.toContain('UXP test user');
      expect(root.textContent).not.toContain('Tools ✓');
      f.panel.destroy();
      f.panel.create(root);
      await waitFor('Connected to BUCK5 Desktop.');
      expect(f.document.querySelectorAll('input')[1].value).toBe(
        `ws://localhost:${server.port}`,
      );
    } finally {
      f.panel.destroy();
      server.stop(true);
      await f.window.happyDOM.close();
    }
  });
  test('mounts once, updates through a real click, and remounts after disposal', async () => {
    const f = fixture();
    const root = f.document.body as unknown as HTMLElement;
    f.panel.create(root);
    f.panel.create(root);
    await settle();
    expect(f.calls).toBe(1);
    expect(root.textContent).toContain('Test.prproj');
    expect(root.textContent).toContain('Cut 01');
    f.setProject(null);
    const button = f.document.querySelector('button');
    if (!button) throw new Error('Missing refresh button');
    button.click();
    await settle();
    expect(root.textContent).toContain('Open a project');
    f.fail(true);
    button.click();
    await settle();
    expect(root.textContent).toContain('Host unavailable');
    f.fail(false);
    f.setProject({ name: 'Other.prproj', getActiveSequence: async () => null });
    button.click();
    await settle();
    expect(root.textContent).toContain('Other.prproj');
    expect(root.textContent).toContain('No active sequence');
    expect(root.textContent).not.toContain('Host unavailable');
    f.panel.destroy();
    f.panel.destroy();
    expect(root.childNodes.length).toBe(0);
    f.panel.create(root);
    await settle();
    expect(root.textContent).toContain('Other.prproj');
    f.panel.destroy();
    await f.window.happyDOM.close();
  });
  test('disposal is safe with a host request still pending', async () => {
    const f = fixture();
    let resolve!: (value: null) => void;
    f.setProject({
      name: 'Pending',
      getActiveSequence: () =>
        new Promise((r) => {
          resolve = r;
        }),
    });
    const root = f.document.body as unknown as HTMLElement;
    f.panel.create(root);
    await settle();
    f.panel.destroy();
    resolve(null);
    await settle();
    expect(root.childNodes.length).toBe(0);
    await f.window.happyDOM.close();
  });
});
