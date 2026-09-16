import { describe, expect, test } from 'bun:test';
import { createClient } from '@buck5/uxp-client';
import type { BridgeSession } from '../src/connection/bridge';
import { contextApi } from '../src/publisher/context';
import { attachPublisher } from '../src/publisher/driver';
import { testExport } from '../src/publisher/exporter';
import {
  exportFilename,
  rangeInfo,
  validatePlan,
} from '../src/publisher/model';
import { resolveRenderOutput } from '../src/publisher/output';
import type {
  Entity,
  ExportFolder,
  ExportPlan,
  PickedFile,
  PublisherHost,
  SourceProject,
} from '../src/publisher/types';

const item = (type: string, id: string): Entity => ({
  type,
  id,
  name: `${type} name`,
});
function fixture() {
  const plan: ExportPlan = {
    project: { id: 'project-guid', path: '/work/test.prproj', name: 'test' },
    sequence: {
      id: 'sequence-guid',
      name: 'Same name',
      endTicks: '2540160000000',
      inTicks: '254016000000',
      outTicks: '762048000000',
      timebase: '10584000000',
      width: 1920,
      height: 1080,
    },
    context: {
      project: item('Project', 'p'),
      edit: item('Edit', 'ed'),
      task: item('Task', 't'),
    },
    range: 'full',
    presetPath: '/presets/review.epr',
    outputFolder: '/exports',
  };
  let current: SourceProject | null = {
    ...plan.project,
    activeSequenceId: 'different-active',
    sequences: [{ ...plan.sequence }],
  };
  const files: PickedFile[] = [],
    calls: string[] = [],
    messages: string[] = [];
  const folder: ExportFolder = {
    nativePath: '/exports',
    getEntries: async () => files,
  };
  const preset: PickedFile = {
    nativePath: plan.presetPath,
    name: 'review.epr',
    getMetadata: async () => ({ size: 100 }),
  };
  const host: PublisherHost = {
    inspect: async () => current,
    extension: async () => '.mp4',
    export: async (_plan, path) => {
      calls.push(path);
      files.push({
        nativePath: path,
        name: path.split('/').pop() ?? '',
        getMetadata: async () => ({ size: 800 }),
      });
      return true;
    },
  };
  return {
    plan,
    host,
    folder,
    preset,
    calls,
    messages,
    report: (message: string) => messages.push(message),
    setCurrent: (value: SourceProject | null) => {
      current = value;
    },
    getCurrent: () => current,
  };
}
describe('Publisher preflight and test export', () => {
  test('formats tokenized render paths and selects the next available version', async () => {
    const calls: { body: unknown }[] = [];
    const client = createClient({
      baseUrl: 'http://localhost:1',
      fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
        calls.push({ body: JSON.parse(String(init?.body)) });
        const body = JSON.parse(String(init?.body)) as {
          data: { version: string };
        };
        const version = body.data.version;
        return new Response(
          JSON.stringify({
            templateName: 'dcc_shot_movie_render',
            output:
              version === '*'
                ? '/buck/work/current/Project name/Production/shots/Sequence name/Edit name/Task name/ppro/render/Edit_v*/Edit_v*.mov'
                : `/buck/work/current/Project name/Production/shots/Sequence name/Edit name/Task name/ppro/render/Edit_v${version.padStart(3, '0')}/Edit_v${version.padStart(3, '0')}.mov`,
          }),
          { headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });
    const context = {
      project: item('Project', 'p'),
      edit: item('Edit', 'ed'),
      task: item('Task', 't'),
    };
    const entries = [
      {
        name: 'Edit name_Task name_v001',
        nativePath:
          '/buck/work/current/Project name/Production/shots/Sequence name/Edit name/Task name/ppro/render/Edit_v001',
        isFile: false,
        getMetadata: async () => ({ size: 0 }),
        getEntries: async () => [],
      },
      {
        name: 'Edit name_Task name_v012',
        nativePath:
          '/buck/work/current/Project name/Production/shots/Sequence name/Edit name/Task name/ppro/render/Edit_v002',
        isFile: false,
        getMetadata: async () => ({ size: 0 }),
        getEntries: async () => [],
      },
      {
        name: 'Other edit_Task name_v099',
        nativePath:
          '/buck/work/current/Project name/Production/shots/Sequence name/Edit name/Task name/ppro/render/Edit name_x_Task name_v004',
        isFile: false,
        getMetadata: async () => ({ size: 0 }),
        getEntries: async () => [],
      },
    ];
    const folder = {
      nativePath:
        '/buck/work/current/Project name/Production/edits/Edit name/Task name/ppro/render',
      getMetadata: async () => ({ size: 0 }),
      getEntries: async () => entries,
    };
    const resolvedFolders: string[] = [];
    const files = {
      projectFolder: async () => folder,
      pickPreset: async () => null,
      listPresets: async () => [],
      pickFolder: async () => null,
      resolveFolder: async (path: string) => {
        resolvedFolders.push(path);
        return folder;
      },
    };
    const output = await resolveRenderOutput(client, files, context, 'mov');
    expect(output).toMatchObject({
      path: '/buck/work/current/Project name/Production/edits/Edit name/Task name/ppro/render/Edit name_Task name_v013/Edit name_Task name_v013.mov',
      filename: 'Edit name_Task name_v013.mov',
      version: 13,
    });
    expect(output.folder).toBe(folder);
    expect(resolvedFolders).toEqual([
      folder.nativePath,
      `${folder.nativePath}/Edit name_Task name_v013`,
    ]);
    expect(
      (calls[0].body as { data: Record<string, string> }).data,
    ).toMatchObject({
      project: 'Project name',
      software: 'ppro',
      shot: 'Edit name',
      task: 'Task name',
      sequence: 'edits',
      output: 'Edit name_Task name',
      extension: 'mov',
      network_share: 'buck',
      version: '*',
    });
  });
  test('removes the Sequence level and preserves Edit/task names across platform paths', async () => {
    const context = fixture().plan.context;
    for (const [prefix, expectedPrefix] of [
      ['/buck', '/buck'],
      ['/System/Volumes/Data/buck', '/buck'],
      ['\\\\buck', '//buck'],
    ]) {
      for (const category of ['shots', 'edits']) {
        let path = `${prefix}/work/current/shots/Production/${category}/shots/shots/shots/ppro/render/old/old.mov`;
        if (prefix.startsWith('\\')) path = path.replace(/\//g, '\\');
        const client = createClient({
          fetch: (async (_url: string | URL | Request) =>
            new Response(JSON.stringify({ output: path }), {
              headers: { 'Content-Type': 'application/json' },
            })) as typeof fetch,
        });
        expect(
          await contextApi.formatRenderPath(client, context, 'mov', '12'),
        ).toBe(
          `${expectedPrefix}/work/current/shots/Production/edits/shots/shots/ppro/render/Edit name_Task name_v012/Edit name_Task name_v012.mov`,
        );
      }
    }
  });
  test('computes full and In/Out ranges with exact tick arithmetic', () => {
    const { plan } = fixture();
    expect(rangeInfo(plan.sequence, 'full')).toMatchObject({
      frames: 240,
      seconds: 10,
      fps: 24,
    });
    expect(rangeInfo(plan.sequence, 'in-out')).toMatchObject({
      frames: 48,
      seconds: 2,
    });
    expect(() =>
      rangeInfo(
        { ...plan.sequence, outTicks: plan.sequence.inTicks },
        'in-out',
      ),
    ).toThrow('nonempty');
    expect(() =>
      rangeInfo({ ...plan.sequence, outTicks: '9999999999999' }, 'in-out'),
    ).toThrow('inside');
    expect(() =>
      rangeInfo({ ...plan.sequence, inTicks: '-1' }, 'in-out'),
    ).toThrow('timing');
  });
  test('keeps selection by ID and rejects changed projects, removed sequences, and stale ranges', () => {
    const f = fixture();
    const current = f.getCurrent();
    if (!current) throw new Error('Fixture requires a project');
    expect(validatePlan(f.plan, current).id).toBe('sequence-guid');
    expect(() => validatePlan(f.plan, { ...current, id: 'different' })).toThrow(
      'project changed',
    );
    expect(() =>
      validatePlan(f.plan, {
        ...current,
        sequences: [{ ...f.plan.sequence, id: 'same-name-different-id' }],
      }),
    ).toThrow('no longer exists');
    expect(() =>
      validatePlan(f.plan, {
        ...current,
        sequences: [{ ...f.plan.sequence, endTicks: '9999' }],
      }),
    ).toThrow('changed');
  });
  test('exports selected sequence with unique sanitized filename and verifies native output', async () => {
    const f = fixture();
    const path = await testExport(
      f.host,
      f.plan,
      f.folder,
      f.preset,
      () => true,
      f.report,
    );
    expect(path).toMatch(/^\/exports\/Same_name_test_\d+_[a-z0-9]+\.mp4$/);
    expect(f.calls).toEqual([path]);
    expect(f.messages.at(-1)).toContain('output found');
    expect(() => exportFilename(f.plan, '../mp4', '1')).toThrow('valid output');
  });
  test('uses the BUCK5 formatted output filename when one is present', async () => {
    const f = fixture();
    f.plan.outputPath = '/exports/Edit_v004/Edit_v004.mp4';
    f.plan.outputVersion = 4;
    const outputFolder = {
      ...f.folder,
      nativePath: '/exports/Edit_v004',
      getEntries: f.folder.getEntries,
    };
    f.plan.outputFolder = outputFolder.nativePath;
    const output = await testExport(
      f.host,
      f.plan,
      outputFolder,
      f.preset,
      () => true,
      f.report,
    );
    expect(output).toBe('/exports/Edit_v004/Edit_v004.mp4');
  });
  test('false native response and missing output never report success', async () => {
    for (const accepted of [false, true]) {
      const f = fixture();
      f.host.export = async () => accepted;
      await expect(
        testExport(f.host, f.plan, f.folder, f.preset, () => true, f.report),
      ).rejects.toThrow(accepted ? 'nonempty' : 'cancelled');
      expect(
        f.messages.some((message) => message.includes('output found')),
      ).toBe(false);
    }
  });
  test('disposal and a project switch during preset probing prevent export', async () => {
    for (const disposed of [false, true]) {
      const f = fixture();
      if (!disposed)
        f.host.extension = async () => {
          f.setCurrent(null);
          return 'mp4';
        };
      await expect(
        testExport(
          f.host,
          f.plan,
          f.folder,
          f.preset,
          () => !disposed,
          f.report,
        ),
      ).rejects.toThrow();
      expect(f.calls).toHaveLength(0);
    }
  });
  test('rejects simultaneous exports across components and releases the lock on failure', async () => {
    const f = fixture();
    let release!: (value: boolean) => void;
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    f.host.export = async () => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    const pending = testExport(
      f.host,
      f.plan,
      f.folder,
      f.preset,
      () => true,
      f.report,
    ).catch((error) => error);
    await ready;
    await expect(
      testExport(f.host, f.plan, f.folder, f.preset, () => true, f.report),
    ).rejects.toThrow('already running');
    release(false);
    await pending;
    const next = fixture();
    expect(
      await testExport(
        next.host,
        next.plan,
        next.folder,
        next.preset,
        () => true,
        next.report,
      ),
    ).toContain('.mp4');
  });
  test('validates Edit/task membership without a BUCK sequence', async () => {
    const f = fixture();
    let bad: 'edit' | 'task' | null = null;
    const requests: { path: string; query?: string }[] = [];
    const client = createClient({
      baseUrl: 'http://localhost:1',
      fetch: (async (url, init) => {
        const path = new URL(String(url)).pathname;
        const query = init?.body
          ? JSON.parse(String(init.body)).query
          : undefined;
        requests.push({ path, query });
        expect(path).not.toContain('/sequences');
        const key = path.endsWith('/p') ? 'edit' : 'task';
        const value = f.plan.context[key];
        return new Response(
          JSON.stringify([
            {
              _key: bad === key ? 'wrong' : value.id,
              type: value.type,
              data: { name: value.name },
            },
          ]),
          { headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });
    expect(await contextApi.validate(client, f.plan.context)).toEqual(
      f.plan.context,
    );
    expect(requests).toContainEqual({
      path: '/advanced/traverse/p',
      query: "# -($Child, 2)> item.type == 'Edit' VIEW item",
    });
    expect(requests).toContainEqual({
      path: '/advanced/traverse/ed',
      query: '# -()> 0,0 $Task VIEW item',
    });
    for (const key of ['edit', 'task'] as const) {
      bad = key;
      await expect(contextApi.validate(client, f.plan.context)).rejects.toThrow(
        'does not belong',
      );
    }
  });
  test('requires launch production metadata and rejects malformed traverse responses', async () => {
    expect(
      contextApi.launchProject({
        projectName: 'ENV_PRODUCTION',
        projectId: '42',
      }),
    ).toEqual({ id: '42', name: 'ENV_PRODUCTION', type: 'Project' });
    for (const value of [
      null,
      {},
      { projectName: 'Production' },
      { projectId: '42' },
    ])
      expect(() => contextApi.launchProject(value)).toThrow('Launch Premiere');
    for (const response of [
      {},
      [{ _key: 's', type: 'Shot', data: { name: 'wrong' } }],
      [{ _key: 'e', type: 'Edit' }],
    ]) {
      const client = createClient({
        fetch: (async (_url: string | URL | Request) =>
          new Response(JSON.stringify(response), {
            headers: { 'Content-Type': 'application/json' },
          })) as typeof fetch,
      });
      await expect(contextApi.edits(client, '42')).rejects.toThrow();
    }
    const client = createClient({
      fetch: (async (_url: string | URL | Request) =>
        new Response('[]', {
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    expect(await contextApi.edits(client, '42')).toEqual([]);
    expect(await contextApi.tasks(client, 'edit')).toEqual([]);
  });
  test('Desktop preview preserves phase context and cannot save, render, or register a publish', async () => {
    const f = fixture(),
      handlers = new Map<string, (payload: unknown) => unknown>();
    const session = {
      closed: false,
      handle: (name: string, callback: (payload: unknown) => unknown) =>
        handlers.set(name, callback),
    };
    attachPublisher(
      session as unknown as BridgeSession,
      f.plan,
      f.host,
      async () => {},
      f.report,
    );
    const request = async (name: string, payload?: unknown) =>
      (await handlers.get(name)?.(payload)) as Record<string, unknown>;
    expect(await request('context')).toMatchObject({
      workfileContext: { edit: { _key: 'ed', type: 'Edit' } },
    });
    expect((await request('context')).workfileContext).not.toHaveProperty(
      'shot',
    );
    const items = await request('publish_items');
    expect(items.value).toHaveLength(1);
    const id = 'premiere:project-guid:sequence-guid',
      context = { comment: 'keep me', unrelated: { value: 1 } };
    expect(
      await request('publish', { item: id, phase: 'validating', context }),
    ).toMatchObject({ context, result: { status: 'success' } });
    for (const phase of ['setup', 'publishing', 'finalizing', 'cleanup'])
      expect(
        await request('publish', { item: id, phase, context }),
      ).toMatchObject({ context, result: { status: 'failed' } });
    expect(await request('save_file')).toEqual({ value: false });
    expect(await request('is_saved')).toEqual({ value: false });
    expect(f.calls).toHaveLength(0);
    await request('run_action', { item: id, action: 'validate' });
    expect(f.messages.at(-1)).toContain('validated');
    session.closed = true;
    await expect(request('publish_items')).rejects.toThrow('closed');
  });
});
