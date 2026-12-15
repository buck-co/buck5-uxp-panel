import { describe, expect, test } from 'bun:test';
import { version as panelVersion } from '../package.json';
import type { BridgeSession } from '../src/connection/bridge';
import { prepareDelivery } from '../src/publisher/delivery';
import {
  auditDependencies,
  type DependencyClip,
  type DependencySequence,
  scanSequenceDependencies,
} from '../src/publisher/dependencies';
import type { Destination } from '../src/publisher/plan';
import {
  attachPublisher,
  hostFullPath,
  type ProductionOptions,
  type PublisherOptions,
  type PublishHost,
} from '../src/publisher/publisher';
import type {
  ExportFolder,
  HostExportPlan,
  PickedFile,
} from '../src/publisher/types';

function fixture(
  range: 'full' | 'in-out' = 'full',
  outputPath?: string,

  extra: Partial<PublisherOptions> & {
    plan?: Partial<HostExportPlan>;
    width?: number;
  } = {},
) {
  const plan: HostExportPlan = {
    project: {
      id: 'project',
      name: 'test',
      path: '/server/production/edit.prproj',
    },
    sequence: {
      id: 'timeline',
      name: 'Edit',
      endTicks: '2540160000000',
      inTicks: '0',
      outTicks: '2540160000000',
      timebase: '10584000000',
      width: extra.width ?? 1920,
      height: 1080,
    },
    range,
    presetPath: '/preset.mov.epr',

    outputFolder: '/test',
    outputPath,
    ...extra.plan,
  };
  const files: PickedFile[] = [],
    calls: string[] = [],
    messages: string[] = [];
  const folder: ExportFolder = {
    nativePath: '/test',
    getEntries: async () => files,
  };
  const root: ExportFolder = {
    nativePath: '/server/production',
    getEntries: async () => [],
  };
  const preset: PickedFile = {
    nativePath: plan.presetPath,
    name: 'mov.epr',
    getMetadata: async () => ({ size: 10 }),
  };
  const host: PublishHost = {
    inspect: async () => ({
      ...plan.project,
      activeSequenceId: null,
      sequences: [plan.sequence],
    }),
    extension: async () => 'mov',
    export: async () => {
      throw new Error('Immediate export must not be used.');
    },
    capabilities: async () => ({ otio: true, ame: true }),
    dependencies: async () => ({
      files: [
        {
          name: 'video',
          path: '/server/production/source.mov',
          kind: 'media',
          offline: false,
        },
      ],
      issues: [],
      sequences: 1,
    }),
    save: async () => {
      calls.push('save');
    },
    otio: async (_plan, path) => {
      calls.push(`otio:${path}`);
      files.push({
        nativePath: path,
        name: path.split('/').pop() ?? '',
        getMetadata: async () => ({ size: 100 }),
        read: async () =>
          JSON.stringify({
            OTIO_SCHEMA: 'Timeline.1',
            tracks: { OTIO_SCHEMA: 'Stack.1' },
          }),
      });
      return true;
    },
    review: async (_plan, mov) => {
      calls.push(`review:${mov}`);
      const path = mov.replace(/\.mov$/, '.mp4');
      files.push({
        name: path.split('/').pop() ?? '',
        nativePath: path,
        getMetadata: async () => ({ size: 2048 }),
      });
    },
    queue: async (_plan, path) => {
      files.push({
        name: path.split('/').pop() ?? '',
        nativePath: path,
        getMetadata: async () => ({ size: 4096 }),
      });
      calls.push(`queue:${path}`);
      return true;
    },
  };
  const handlers = new Map<string, (payload: unknown) => unknown>();
  const session = {
    closed: false,
    handle: (name: string, handler: (payload: unknown) => unknown) =>
      handlers.set(name, handler),
  };
  const {
    runs: [{ id }],
  } = attachPublisher(session as unknown as BridgeSession, {
    plans: [plan],
    root,
    folder,
    preset,
    completed: () => true,
    host,
    report: (message) => messages.push(message),
    ...extra,
  });
  type Reply = {
    context: Record<string, unknown>;
    result: { status: string; message: string };
  };
  const request = async (name: string, payload?: unknown) =>
    handlers.get(name)?.(payload);
  const step = async (
    key: string,
    phase = 'publishing',
    context: Record<string, unknown> = {},
  ) =>
    (await request('publish', {
      item: `${id}:${key}`,
      phase,
      context,
    })) as Reply;
  const validate = async () => {
    const r = await step('dependencies', 'validating');
    expect(r.result.status).toBe('success');
    expect(r.result.message).toContain('media/proxy paths');
    expect(r.result.message).toContain('MOV: ');
    expect(r.result.message).toContain('OTIO: ');
  };
  return {
    production: extra.production,
    plan,
    host,
    root,
    folder,
    preset,
    files,
    calls,
    messages,
    session,
    request,
    step,
    validate,
    id,
  };
}
describe('Desktop Publisher: one sequence', () => {
  test('rehearsal verifies OTIO and submits the MOV through the picked folder after a directory retry', async () => {
    const stem = 'Lake Group_Main_Edit_v001';
    const destination: Destination = {
      context: {
        project: { id: 'p', name: 'POST_SANDBOX', type: 'Project' },
        editGroup: { id: 'g', name: 'Lake Group', type: 'Group' },
        edit: { id: 'e', name: 'Main', type: 'Edit' },
        task: { id: 't', name: 'Edit', type: 'Task' },
      },
      output: {
        path: `/server/Production/edits/render/Lake Group/Main/Edit/ppro/${stem}/${stem}.mov`,
        filename: `${stem}.mov`,
        version: 1,
        folder: null,
      },
    };
    const reopen = async (): Promise<never> => {
      throw new Error(
        'Could not find an entry of file:///Publish_Test/BUCK5%2520Rehearsal',
      );
    };
    const created: string[] = [];
    let offline = true;
    const grant = (nativePath: string): ExportFolder => ({
      nativePath,
      getEntries: async () =>
        f.files.filter(
          (file) => file.nativePath === `${nativePath}/${file.name}`,
        ),
      async createFolder(name) {
        if (name === 'edits' && offline) throw new Error('Storage offline');
        created.push(name);
        return grant(`${nativePath}/${name}`);
      },
    });
    prepareDelivery(
      new Map([['timeline', destination]]),
      { findFolder: reopen, resolveFolder: reopen },
      grant('/Desktop/Publish_Test'),
    );
    const { folder, path } = destination.output;
    if (!folder) throw new Error('Missing rehearsal folder');
    const f = fixture('full', path, {
      folder,
      plan: { outputFolder: folder.nativePath },
    });
    await f.validate();
    expect(created).toEqual([]);
    await f.request('save_file');
    expect((await f.step('export')).result.message).toContain(
      'Storage offline',
    );
    offline = false;
    expect((await f.step('export')).result.status).toBe('success');
    expect(
      created.filter((name) => name.startsWith('BUCK5 Rehearsal ')),
    ).toHaveLength(1);
    expect(path).toContain('/Desktop/Publish_Test/BUCK5 Rehearsal ');
    expect(path).toContain('/Lake Group/');
    expect(f.calls).toEqual([
      'save',
      `otio:${path.replace(/\.mov$/, '.otio')}`,
      `queue:${path}`,
    ]);
  });
  test('rehearsal needs no review encoder and ignores unrelated MP4s', async () => {
    const f = fixture('full', '/test/Edit_v003.mov');
    delete f.host.review;
    f.files.push({
      nativePath: '/test/Edit_v003.mp4',
      name: 'Edit_v003.mp4',
      getMetadata: async () => ({ size: 1 }),
    });
    const config = await f.request('configuration');
    expect(JSON.stringify(config)).not.toMatch(/ffmpeg|mp4/i);
    const validation = await f.step('dependencies', 'validating');
    expect(validation.result.status).toBe('success');
    expect(validation.result.message).not.toContain('MP4');
    expect(validation.context.premiereRehearsal).toMatchObject({
      previewPath: null,
    });
    await f.request('save_file');
    expect((await f.step('finish', 'finalizing')).result.status).toBe('failed');
    expect((await f.step('export')).result.status).toBe('success');
    expect((await f.step('finish', 'finalizing')).result.message).toContain(
      'Verified MOV and OTIO',
    );
    expect(f.files.map((file) => file.name)).toEqual([
      'Edit_v003.mp4',
      'Edit_v003.otio',
      'Edit_v003.mov',
    ]);
  });
  test('a failed dependency recheck invalidates a previous successful validation', async () => {
    const f = fixture();
    await f.validate();
    await f.request('save_file');
    f.host.extension = async () => 'mp4';
    expect((await f.step('dependencies', 'validating')).result.status).toBe(
      'failed',
    );
    f.host.extension = async () => 'mov';
    expect((await f.step('export')).result.message).toContain(
      'Check dependencies',
    );
    expect(f.calls).toEqual(['save']);
  });
  test('uses the resolved Edit/task/version for both video and OTIO', async () => {
    const f = fixture('full', '/test/Trailer_Previs_v013.mov');
    await f.validate();
    await f.request('save_file');
    expect((await f.step('export')).result.status).toBe('success');
    expect(f.calls).toEqual([
      'save',
      'otio:/test/Trailer_Previs_v013.otio',
      'queue:/test/Trailer_Previs_v013.mov',
    ]);
  });
  test('executes actual phase payloads in order, lists no Aquarium rows and keeps shared context', async () => {
    const f = fixture();
    const payload = (await f.request('publish_items')) as {
      value: {
        actions: unknown[];
        children: { title: string; phases: string[]; hidden: boolean }[];
      }[];
    };
    expect(payload.value).toHaveLength(1);
    const steps = payload.value[0].children;
    expect(steps.map((item) => item.title)).toEqual([
      '1/1 - Edit — Check dependencies',
      '1/1 - Edit — Export Medias',
      '1/1 - Edit — Report result',
    ]);
    expect(steps.every((item) => !item.hidden)).toBe(true);
    expect(payload.value[0].actions).toEqual([]);
    expect(await f.request('configuration')).toMatchObject({
      features: { comments: false, thumbnails: false },
    });
    await f.validate();
    expect(f.calls).toEqual([]);
    expect(await f.request('is_saved')).toEqual({ value: false });
    expect(await f.request('save_file')).toEqual({ value: true });
    let context: Record<string, unknown> = {
      publishComment: 'preserved',
      anotherDriver: { flag: true },
    };
    for (const key of ['export', 'finish']) {
      const result = await f.step(
        key,
        key === 'finish' ? 'finalizing' : 'publishing',
        context,
      );
      expect(result.result.status).toBe('success');
      context = result.context;
      expect(context.publishComment).toBe('preserved');
      expect(context.anotherDriver).toEqual({ flag: true });
    }
    // Production rows are unknown in a rehearsal.
    expect((await f.step('aquarium', 'finalizing')).result.status).toBe(
      'failed',
    );
    expect(f.calls[0]).toBe('save');
    expect(f.calls[1].replace(/^otio:/, '').replace(/\.otio$/, '')).toBe(
      f.calls[2].replace(/^queue:/, '').replace(/\.mov$/, ''),
    );
    expect(f.messages.at(-2)).toContain('Aquarium writes skipped');
    await f.step('export');
    expect(f.calls.filter((call) => call.startsWith('queue:'))).toHaveLength(1);
  });
  test('rejects phase spoofing and does not trust an incoming successful run context', async () => {
    const f = fixture();
    expect((await f.step('export', 'validating')).result.status).toBe('failed');
    expect(
      (
        await f.step('export', 'publishing', {
          premiereRehearsal: { saved: true, otioVerified: true },
        })
      ).result.status,
    ).toBe('failed');
    expect(f.calls).toEqual([]);
  });
  test('the combined check accepts In/Out and blocks missing capabilities, bad presets, stale source and outside media', async () => {
    expect(
      (await fixture('in-out').step('dependencies', 'validating')).result
        .status,
    ).toBe('success');
    for (const problem of ['capability', 'preset', 'source', 'media']) {
      const f = fixture();
      if (problem === 'capability')
        f.host.capabilities = async () => ({ otio: false, ame: true });
      if (problem === 'preset') f.host.extension = async () => 'mp4';
      if (problem === 'source') f.host.inspect = async () => null;
      if (problem === 'media')
        f.host.dependencies = async () => ({
          files: [
            {
              name: 'outside',
              path: '/server/production-other/clip.mov',
              kind: 'media',
              offline: false,
            },
          ],
          issues: [],
          sequences: 1,
        });
      const result = await f.step('dependencies', 'validating');
      expect(result.result.status).toBe('failed');
      expect(f.calls).toEqual([]);
    }
  });
  test('failed save and OTIO failure prevent Media Encoder submission', async () => {
    const f = fixture();
    f.host.save = async () => {
      throw new Error('cancelled');
    };
    await f.validate();
    expect(await f.request('save_file')).toEqual({ value: false });
    expect((await f.step('export')).result.status).toBe('failed');
    f.host.save = async () => {};
    await f.request('save_file');
    f.host.otio = async () => false;
    expect((await f.step('export')).result.status).toBe('failed');
    expect((await f.step('export')).result.message).toContain(
      'already attempted',
    );
    expect(f.calls).toEqual([]);
  });
  test('missing, empty or invalid OTIO stops queueing and is not automatically overwritten', async () => {
    for (const kind of ['missing', 'empty', 'invalid']) {
      const f = fixture();
      await f.validate();
      await f.request('save_file');
      let exports = 0;
      f.host.otio = async (_plan, path) => {
        exports++;
        if (kind !== 'missing')
          f.files.push({
            name: path.split('/').pop() ?? '',
            nativePath: path,
            getMetadata: async () => ({ size: kind === 'empty' ? 0 : 10 }),
            read: async () => '{}',
          });
        return true;
      };
      expect((await f.step('export')).result.status).toBe('failed');
      expect((await f.step('export')).result.status).toBe('failed');
      expect(exports).toBe(1);
      expect(f.calls).toEqual(['save']);
    }
  });
  test('uncertain queue outcomes cannot enqueue again on Desktop Retry', async () => {
    const f = fixture();
    await f.validate();
    await f.request('save_file');
    let requests = 0;
    f.host.queue = async () => {
      requests++;
      throw new Error('connection lost after dispatch');
    };
    expect((await f.step('export')).result.status).toBe('failed');
    expect((await f.step('export')).result.message).toContain('uncertain');
    expect(requests).toBe(1);
  });
  test('closed session and concurrent dispatch cannot start another native operation', async () => {
    const f = fixture();
    await f.validate();
    await f.request('save_file');
    let entered!: () => void, release!: (value: boolean) => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    f.host.otio = async () => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    const first = f.step('export');
    await ready;
    expect((await f.step('export')).result.message).toContain(
      'already running',
    );
    f.session.closed = true;
    release(false);
    await first;
    expect((await f.step('export')).result.message).toContain('closed');
  });
});

describe('Desktop Publisher: several sequences', () => {
  function batch(startQueue = false) {
    const f = fixture();
    const plans = [
      f.plan,
      { ...f.plan, sequence: { ...f.plan.sequence, id: 'second-sequence' } },
    ];
    f.host.inspect = async () => ({
      ...f.plan.project,
      activeSequenceId: 'unselected',
      sequences: [
        ...plans.map((plan) => plan.sequence),
        { ...f.plan.sequence, id: 'unselected' },
      ],
    });
    const inspected: string[] = [];
    const dependencies = f.host.dependencies;
    f.host.dependencies = async (plan) => {
      inspected.push(plan.sequence.id);
      return dependencies(plan);
    };
    f.host.startQueue = async () => {
      f.calls.push('startQueue');
      return true;
    };
    attachPublisher(f.session as unknown as BridgeSession, {
      plans,
      root: f.root,
      folder: f.folder,
      preset: f.preset,
      completed: () => {
        f.calls.push('verify');
        return true;
      },
      host: f.host,
      report: f.messages.push.bind(f.messages),
      startQueue,
    });
    return { ...f, plans, inspected };
  }
  type Root = { id: string; children: { id: string; phases: string[] }[] };
  type Reply = {
    result: { status: string; message: string };
    context: Record<string, unknown>;
  };
  test('every report row and failure identifies its sequence, including duplicate names and nested steps', async () => {
    const f = batch();
    type Item = { id: string; title: string; children: Item[] };
    const result = (await f.request('publish_items')) as { value: Item[] };
    function check(item: Item, prefix: string) {
      expect(item.title).toStartWith(prefix);
      for (const child of item.children) check(child, prefix);
    }
    result.value.forEach((item, index) => {
      check(item, `${index + 1}/2 - Edit — `);
    });
    f.host.dependencies = async () => ({
      files: [],
      sequences: 1,
      issues: ['Missing media'],
    });
    const reply = (await f.request('publish', {
      item: `${result.value[1].id}:dependencies`,
      phase: 'validating',
    })) as Reply;
    expect(reply.result.status).toBe('failed');
    expect(reply.result.message).toStartWith('[2/2 - Edit]');
    expect(reply.result.message).toContain('Missing media');
    expect(f.messages.at(-1)).toStartWith('[2/2 - Edit]');
    const refreshed = (await f.request('publish_items')) as { value: Item[] };
    expect(refreshed.value).toEqual(result.value);
  });
  test.each([false, true])(
    'saves once and retains batch results across retries (start queue: %s)',
    async (startQueue) => {
      const f = batch(startQueue);
      const { value: roots } = (await f.request('publish_items')) as {
        value: Root[];
      };
      expect(roots).toHaveLength(2);
      expect(await f.request('save_file')).toEqual({ value: true });
      let context: Record<string, unknown> = {
        comment: 'both cuts',
        unrelated: { keep: true },
      };
      for (const phase of ['validating', 'publishing', 'finalizing']) {
        for (const root of roots) {
          for (const item of root.children.filter((item) =>
            item.phases.includes(phase),
          )) {
            const reply = (await f.request('publish', {
              item: item.id,
              phase,
              context,
            })) as Reply;
            expect(reply.result.status).not.toBe('failed');
            context = reply.context;
          }
        }
      }
      expect(f.calls.filter((call) => call === 'save')).toHaveLength(1);
      expect(f.calls.filter((call) => call === 'startQueue')).toHaveLength(
        startQueue ? 1 : 0,
      );
      if (startQueue)
        expect(f.calls.indexOf('startQueue')).toBeGreaterThan(
          Math.max(
            ...f.calls.map((call, index) =>
              call.startsWith('queue:') ? index : -1,
            ),
          ),
        );
      const firstVerify = f.calls.indexOf('verify');
      expect(firstVerify).toBeGreaterThan(0);
      expect(
        f.calls
          .slice(0, firstVerify)
          .filter((call) => call.startsWith('queue:')),
      ).toHaveLength(2);
      if (startQueue)
        expect(f.calls.indexOf('startQueue')).toBeLessThan(firstVerify);
      const outputs = f.calls.filter((call) => call.startsWith('queue:'));
      expect(outputs).toHaveLength(2);
      expect(new Set(outputs).size).toBe(2);
      expect(new Set(f.inspected)).toEqual(
        new Set(['timeline', 'second-sequence']),
      );
      expect(context.comment).toBe('both cuts');
      expect(context.unrelated).toEqual({ keep: true });
      expect(Object.keys(context.premiereRehearsals as object)).toEqual([
        'timeline',
        'second-sequence',
      ]);
      const repeated = (await f.request('publish', {
        item: `${roots[0].id}:export`,
        phase: 'publishing',
        context,
      })) as Reply;
      expect(repeated.result.message).toContain(
        'Render outputs already verified',
      );
      expect(f.calls.filter((call) => call === 'startQueue')).toHaveLength(
        startQueue ? 1 : 0,
      );
      expect(f.calls.filter((call) => call.startsWith('queue:'))).toHaveLength(
        2,
      );
      expect(
        Object.keys(repeated.context.premiereRehearsals as object),
      ).toHaveLength(2);
    },
  );
  test('a grouped export cannot queue a batch with an unchecked sequence', async () => {
    const f = batch(true);
    const { value: roots } = (await f.request('publish_items')) as {
      value: Root[];
    };
    await f.request('save_file');
    await f.request('publish', {
      item: `${roots[0].id}:dependencies`,
      phase: 'validating',
    });
    const reply = (await f.request('publish', {
      item: `${roots[0].id}:export`,
      phase: 'publishing',
    })) as Reply;
    expect(reply.result.status).toBe('failed');
    expect(f.calls).toEqual(['save']);
  });
  test('a queue start failure is a warning, not a failed render step', async () => {
    const f = batch(true);
    f.host.startQueue = async () => {
      throw new Error('Requires Premiere 26.3');
    };
    const { value: roots } = (await f.request('publish_items')) as {
      value: Root[];
    };
    await f.request('save_file');
    let last: Reply | undefined;
    for (const phase of ['validating', 'publishing'])
      for (const root of roots)
        for (const item of root.children.filter((item) =>
          item.phases.includes(phase),
        ))
          last = (await f.request('publish', {
            item: item.id,
            phase,
          })) as Reply;
    const ame = (await f.request('publish', {
      item: `${roots[1].id}:export`,
      phase: 'publishing',
    })) as Reply;
    expect(ame.result.status).toBe('success');
    expect(last?.result.status).not.toBe('failed');
    expect(f.messages.join('\n')).toContain('queue was not started');
    expect(f.calls.filter((call) => call.startsWith('queue:'))).toHaveLength(2);
  });
  test('sends the nearest template-resolvable path as full_path', async () => {
    const f = fixture();
    const handlers = new Map<string, (payload: unknown) => unknown>();
    const messages: string[] = [];
    const asked: string[] = [];
    attachPublisher(
      {
        closed: false,
        handle: (name: string, handler: (payload: unknown) => unknown) =>
          handlers.set(name, handler),
      } as unknown as BridgeSession,
      {
        plans: [f.plan],
        root: f.root,
        folder: f.folder,
        preset: f.preset,
        completed: () => true,
        host: f.host,
        report: (message) => messages.push(message),
        templateResolves: async (path) => {
          asked.push(path);
          return path === '/server/production';
        },
      },
    );
    const context = (await handlers.get('context')?.(undefined)) as {
      full_path: string;
      source_path: string;
    };
    expect(context.full_path).toBe('/server/production');
    expect(context.source_path).toBe('/server/production/edit.prproj');
    expect(asked).toEqual([
      '/server/production/edit.prproj',
      '/server/production',
    ]);
    expect(messages).toEqual([]);
  });
  test('full_path search prefers the deepest match, tolerates errors and times out', async () => {
    const path = '/buck/work/edits/work/ppro/edit/x.prproj';
    expect(await hostFullPath(path, async () => true)).toBe(path);
    expect(
      await hostFullPath(path, async (candidate) => {
        if (candidate.endsWith('.prproj')) throw new Error('offline');
        return candidate.split('/').length <= 6;
      }),
    ).toBe('/buck/work/edits/work/ppro');
    expect(await hostFullPath(path, async () => false)).toBeNull();
    expect(await hostFullPath('edit.prproj', async () => true)).toBeNull();
    expect(
      await hostFullPath(path, () => new Promise<boolean>(() => {}), 20),
    ).toBeNull();
  });
  test('falls back to the project path and reports when no template matches', async () => {
    const f = fixture();
    const handlers = new Map<string, (payload: unknown) => unknown>();
    const messages: string[] = [];
    attachPublisher(
      {
        closed: false,
        handle: (name: string, handler: (payload: unknown) => unknown) =>
          handlers.set(name, handler),
      } as unknown as BridgeSession,
      {
        plans: [f.plan],
        root: f.root,
        folder: f.folder,
        preset: f.preset,
        completed: () => true,
        host: f.host,
        report: (message) => messages.push(message),
        templateResolves: async () => false,
      },
    );
    const context = (await handlers.get('context')?.(undefined)) as {
      full_path: string;
    };
    expect(context.full_path).toBe('/server/production/edit.prproj');
    expect(messages.join('\n')).toContain('No BUCK5 template matches');
  });
  test('sends Desktop only context entities it can resolve', async () => {
    const f = fixture();
    const handlers = new Map<string, (payload: unknown) => unknown>();
    attachPublisher(
      {
        closed: false,
        handle: (name: string, handler: (payload: unknown) => unknown) =>
          handlers.set(name, handler),
      } as unknown as BridgeSession,
      {
        plans: [
          {
            ...f.plan,
            context: {
              project: { id: 'p', name: 'POST', type: 'Project' },
              editGroup: undefined as unknown as never,
              edit: { id: 'e', name: 'CraterLake', type: 'Edit' },
              task: { id: 't', name: 'conform', type: 'Task' },
            },
          },
        ],
        root: f.root,
        folder: f.folder,
        preset: f.preset,
        completed: () => true,
        host: f.host,
        report: () => {},
      },
    );
    const context = (await handlers.get('context')?.(undefined)) as {
      full_path: string;
      workfileContext: Record<string, unknown>;
    };
    expect(context.full_path).toBe('/server/production/edit.prproj');
    expect(Object.keys(context.workfileContext)).toEqual([
      'project',
      'edit',
      'task',
    ]);
  });
  test('one failed OTIO does not borrow another sequence verification or enqueue its video', async () => {
    const f = batch();
    const { value: roots } = (await f.request('publish_items')) as {
      value: Root[];
    };
    const otio = f.host.otio;
    f.host.otio = async (plan, path) =>
      plan.sequence.id === 'second-sequence' ? false : otio(plan, path);
    await f.request('save_file');
    for (const root of roots) {
      const checks = root.children.filter((item) =>
        item.phases.includes('validating'),
      );
      expect(checks).toHaveLength(1);
      const reply = (await f.request('publish', {
        item: checks[0].id,
        phase: 'validating',
      })) as Reply;
      expect(reply.result.status).toBe('success');
    }
    const step = async (index: number, key: string) =>
      (await f.request('publish', {
        item: `${roots[index].id}:${key}`,
        phase: 'publishing',
      })) as Reply;
    const first = await step(0, 'export');
    expect(first.result.status).toBe('failed');
    expect(first.result.message).toStartWith('[2/2 - Edit]');
    expect((await step(1, 'export')).result.status).toBe('failed');
    expect((await step(0, 'export')).result.status).toBe('failed');
    expect(f.calls.filter((call) => call.startsWith('queue:'))).toHaveLength(1);
  });
  test('rejects empty, duplicate and mixed-project batches before registering handlers', () => {
    const f = fixture();
    for (const plans of [
      [],
      [f.plan, f.plan],
      [
        f.plan,
        {
          ...f.plan,
          project: { ...f.plan.project, id: 'different' },
          sequence: { ...f.plan.sequence, id: 'other' },
        },
      ],
    ])
      expect(() =>
        attachPublisher(f.session as unknown as BridgeSession, {
          plans,
          root: f.root,
          folder: f.folder,
          preset: f.preset,
          completed: () => true,
          host: f.host,
          report: () => {},
        }),
      ).toThrow();
  });
  test('a removed batch sequence prevents saving and closed rooms reject further requests', async () => {
    const f = batch();
    f.host.inspect = async () => ({
      ...f.plan.project,
      activeSequenceId: 'timeline',
      sequences: [f.plan.sequence],
    });
    expect(await f.request('save_file')).toEqual({ value: false });
    expect(f.calls).toEqual([]);
    f.session.closed = true;
    const reply = (await f.request('publish', {
      item: 'anything',
      phase: 'publishing',
      context: { keep: 1 },
    })) as Reply;
    expect(reply.result.message).toContain('closed');
    expect(reply.context).toEqual({ keep: 1 });
  });
});

describe('Sequence media path audit', () => {
  test('includes timeline audio references, excludes unused bin media, and preserves every referring track', async () => {
    const reads: string[] = [];
    const media = (name: string, path: string): DependencyClip => ({
      name,
      isSequence: async () => false,
      getSequence: async () => {
        throw new Error('not nested');
      },
      isMergedClip: async () => false,
      isMulticamClip: async () => false,
      isOffline: async () => false,
      hasProxy: async () => false,
      getProxyPath: async () => '',
      getMediaFilePath: async () => {
        reads.push(name);
        return path;
      },
    });
    const projectBin = {
      video: media('picture.mov', '/root/picture.mov'),
      audio: media('reference.mp4', '/other/reference.mp4'),
      unused: media('unused.mov', '/other/unused.mov'),
    };
    const track = (name: string, item: DependencyClip, clipName: string) => ({
      name,
      getTrackItems: () => [
        { getProjectItem: async () => item, getName: async () => clipName },
      ],
    });
    const timeline: DependencySequence = {
      guid: { toString: () => 'chosen-timeline' },
      name: 'Selected edit',
      getVideoTrackCount: async () => 1,
      getAudioTrackCount: async () => 2,
      getVideoTrack: async () => track('Picture', projectBin.video, 'Cut'),
      getAudioTrack: async (index) =>
        track(
          index === 0 ? 'Music' : 'Reference',
          projectBin.audio,
          index === 0 ? 'Music clip' : 'Reference clip',
        ),
    };
    const scan = await scanSequenceDependencies(
      timeline,
      (item) => item as DependencyClip,
    );
    expect(scan.files.map((file) => file.path)).toEqual([
      '/root/picture.mov',
      '/other/reference.mp4',
    ]);
    expect(reads).not.toContain('unused.mov');
    const error = auditDependencies(scan, '/root').issues;
    expect(error).toHaveLength(1);
    expect(error[0]).toContain('Selected edit → Audio 1 (Music) → Music clip');
    expect(error[0]).toContain(
      'Selected edit → Audio 2 (Reference) → Reference clip',
    );
    expect(error[0]).not.toContain('unused.mov');
    expect(error[0]).not.toContain('Video 1');
  });
  test('checks path boundaries, offline proxies, traversal and distinct mounts', () => {
    const files = [
      '/server/project/a.mov',
      '/server/project-other/a.mov',
      '/server/project/../a.mov',
      '/Volumes/project/a.mov',
    ].map((path) => ({
      name: 'clip',
      path,
      kind: 'media' as const,
      offline: false,
    }));
    files[0].offline = true;
    const result = auditDependencies(
      { files, sequences: 1, issues: ['uninspectable source'] },
      '/server/project',
    );
    expect(result.issues).toHaveLength(5);
    expect(
      auditDependencies(
        {
          files: [
            {
              ...files[0],
              path: '/System/Volumes/Data/buck/project/a.mov',
              offline: false,
            },
          ],
          sequences: 1,
          issues: [],
        },
        '/buck/project',
      ).issues,
    ).toEqual([]);
  });
  test('traverses nested timelines, inspects proxies and reports opaque sources', async () => {
    const clip = (overrides: Partial<DependencyClip> = {}): DependencyClip => ({
      name: 'media',
      isSequence: async () => false,
      getSequence: async () => {
        throw new Error('not sequence');
      },
      isMergedClip: async () => false,
      isMulticamClip: async () => false,
      isOffline: async () => false,
      getMediaFilePath: async () => '/root/clip.mov',
      hasProxy: async () => true,
      getProxyPath: async () => '/outside/proxy.mov',
      ...overrides,
    });
    const seq = (id: string, clips: DependencyClip[]): DependencySequence => ({
      guid: { toString: () => id },
      name: id,
      getVideoTrackCount: async () => 1,
      getAudioTrackCount: async () => 0,
      getVideoTrack: async () => ({
        getTrackItems: () =>
          clips.map((clip) => ({ getProjectItem: async () => clip })),
      }),
      getAudioTrack: async () => {
        throw new Error('no audio');
      },
    });
    const nested = seq('nested', [clip()]);
    const root = seq('root', [
      clip({ isSequence: async () => true, getSequence: async () => nested }),
      clip({ isMulticamClip: async () => true }),
    ]);
    const scan = await scanSequenceDependencies(
      root,
      (item) => item as DependencyClip,
    );
    expect(scan.sequences).toBe(2);
    expect(scan.files.map((file) => file.kind)).toEqual(['media', 'proxy']);
    const audit = auditDependencies(scan, '/root');
    expect(audit.issues).toHaveLength(2);
    expect(audit.issues.join()).toContain('multicam');
    expect(audit.issues.join()).toContain('/outside/proxy.mov');
  });
});

describe('Desktop Publisher: production publish', () => {
  const context = {
    project: { id: 'p1', name: 'POST_SANDBOX', type: 'Project' },
    editGroup: { id: 'g1', name: 'Campaign', type: 'Group' },
    edit: { id: 'e1', name: 'Launch', type: 'Edit' },
    task: { id: 't1', name: 'Online', type: 'Task' },
  };
  function beta(progress?: PublisherOptions['progress'], width?: number) {
    const mov = '/test/Campaign_Launch_Online_v004.mov';
    const f = fixture('full', mov, {
      plan: { context, outputVersion: 4 },
      startQueue: true,
      progress,
      width,
      production: {
        serverOnly: true,
        settle: { intervalMs: 0, sleep: async () => {} },
        async versionUp(project) {
          const saved = {
            ...project,
            path: '/server/production/edit_v004.prproj',
          };
          f.plan.project = saved;
          f.calls.push('saveAs');
          return saved;
        },
      },
    });
    f.host.startQueue = async () => {
      f.calls.push('startQueue');
      return true;
    };
    return { f, mov };
  }

  test('skipping dependency checks still protects existing media', async () => {
    const { f, mov } = beta();
    f.host.dependencies = async () => {
      throw new Error('Unexpected scan');
    };
    f.files.push({
      name: mov.split('/').pop() ?? '',
      nativePath: mov,
      getMetadata: async () => ({ size: 1 }),
    });
    await f.request('save_file');
    const { result } = await f.step('otio');
    expect(result.status).toBe('failed');
    expect(result.message).toContain('Video destination exists');
    expect(f.calls).toEqual(['saveAs']);
  });

  test('a failed enabled scan blocks export', async () => {
    const { f } = beta();
    f.host.dependencies = async () => {
      throw new Error('Missing source');
    };
    await f.request('save_file');
    expect((await f.step('dependencies', 'validating')).result.status).toBe(
      'failed',
    );
    expect((await f.step('otio')).result.status).toBe('failed');
    expect(f.calls).toEqual(['saveAs']);
  });

  test('an unconfirmed AME start prompts manual recovery without resubmission', async () => {
    const { f, mov } = beta();
    f.host.startQueue = async () => {
      f.calls.push('startQueue');
      return false;
    };
    await f.request('save_file');
    await f.step('otio');
    const { result } = await f.step('mov');
    expect(result.status).toBe('failed');
    expect(result.message).toContain('Start it in Media Encoder');
    await f.request('save_file');
    expect((await f.step('mov')).result.status).toBe('success');
    expect(f.calls).toEqual([
      'saveAs',
      'otio:' + mov.replace('.mov', '.otio'),
      'queue:' + mov,
      'startQueue',
    ]);
  });

  test('beta requires OTIO and MOV even if the MP4 step is unchecked and FFmpeg is unavailable', async () => {
    const { f } = beta(undefined, 1001);
    f.host.review = undefined;
    await f.request('save_file');
    await f.validate();
    expect((await f.step('mov', 'publishing')).result.status).toBe('failed');
    expect(f.calls).toEqual(['saveAs']);
    expect((await f.step('otio')).result.status).toBe('success');
    expect((await f.step('finish', 'finalizing')).result.status).toBe('failed');
    expect((await f.step('mov', 'publishing')).result.status).toBe('success');
    const result = await f.step('finish', 'finalizing');
    expect(result.result.status).toBe('success');
    expect(result.result.message).toContain('MP4 skipped');
    expect(f.files).toHaveLength(2);
    f.files.shift();
    expect((await f.step('finish', 'finalizing')).result.status).toBe('failed');
  });

  test('a requested MP4 failure blocks finish and retries without repeating OTIO, MOV or Save As', async () => {
    const updates: unknown[] = [];
    const { f } = beta((event) => updates.push(event));
    const review = f.host.review;
    f.host.review = async (_plan, _mov, _closed, progress) => {
      progress?.({ message: 'FFmpeg 50%', percent: 50 });
      throw new Error('FFmpeg failed');
    };
    await f.request('save_file');
    await f.validate();
    await f.step('otio');
    await f.step('mov', 'publishing');
    expect(
      (await f.step('mp4', 'publishing', { acceptsPublishProgress: true }))
        .result.status,
    ).toBe('failed');
    expect(updates).toEqual([
      expect.objectContaining({
        percent: 50,
        item: f.id + ':mp4',
        notifyDesktop: true,
      }),
      null,
    ]);
    expect((await f.step('finish', 'finalizing')).result.status).toBe('failed');
    f.host.review = review;
    await f.request('save_file');
    await f.validate();
    await f.step('otio');
    await f.step('mov', 'publishing');
    expect((await f.step('mp4', 'publishing')).result.status).toBe('success');
    expect((await f.step('finish', 'finalizing')).result.status).toBe(
      'success',
    );
    expect(f.calls).toHaveLength(5);
  });

  test('mixed beta batch queues both masters before starting AME once and encodes only the selected MP4', async () => {
    const { f } = beta();
    const second = {
      ...f.plan,
      sequence: { ...f.plan.sequence, id: 'other' },
      outputPath: '/test/Other_Edit_Online_v004.mov',
    };
    f.host.inspect = async () => ({
      ...f.plan.project,
      activeSequenceId: null,
      sequences: [f.plan.sequence, second.sequence],
    });
    const { runs } = attachPublisher(f.session as unknown as BridgeSession, {
      plans: [f.plan, second],
      root: f.root,
      folder: f.folder,
      preset: f.preset,
      host: f.host,
      production: f.production,
      startQueue: true,
      completed: () => true,
      report: () => {},
    });
    const { value: groups } = (await f.request('publish_items')) as {
      value: {
        children: { id: string; phases: string[]; locked: boolean }[];
      }[];
    };
    const rows = groups.flatMap((g) => g.children);
    const skip = new Set([runs[0].id + ':mp4', runs[1].id + ':dependencies']);
    let scans = 0;
    const scan = f.host.dependencies;
    f.host.dependencies = async (plan) => {
      scans++;
      return scan(plan);
    };
    f.host.prepareQueue = async (count) => {
      f.calls.push('launch:' + count);
      return {
        wait: async () => {
          f.calls.push('wait');
        },
        dispose: () => {
          f.calls.push('dispose');
        },
      };
    };
    expect(await f.request('save_file')).toEqual({ value: true });
    const order: string[] = [];
    for (const phase of ['validating', 'publishing', 'finalizing'])
      for (const row of rows) {
        if (!row.phases.includes(phase)) continue;
        if (skip.has(row.id)) {
          expect(row.locked).toBe(false);
          continue;
        }
        const result = await f.request('publish', { item: row.id, phase });
        expect(result).toMatchObject({ result: { status: 'success' } });
        order.push(phase + ':' + row.id.split(':').pop());
      }
    expect(scans).toBe(1);
    expect(order).toEqual([
      'validating:dependencies',
      'publishing:otio',
      'publishing:otio',
      'publishing:mov',
      'publishing:mov',
      'publishing:mp4',
      'finalizing:finish',
      'finalizing:finish',
    ]);
    expect(f.calls.slice(0, 3).map((call) => call.split(':')[0])).toEqual([
      'saveAs',
      'otio',
      'otio',
    ]);
    expect(f.calls.slice(3)).toEqual([
      'launch:2',
      `queue:${f.plan.outputPath}`,
      `queue:${second.outputPath}`,
      'wait',
      'startQueue',
      'dispose',
      `review:${second.outputPath}`,
    ]);
    expect(f.files).toHaveLength(5);
  });

  test('beta exports three server files, rejects Aquarium actions and verifies files again at finish', async () => {
    const { f, mov } = beta();
    expect(await f.request('configuration')).toMatchObject({
      title: expect.stringContaining('server export'),
      description: expect.stringContaining(
        'Starts the entire Media Encoder queue',
      ),
      features: { comments: false, thumbnails: false },
    });
    const list = (await f.request('publish_items')) as {
      value: {
        children: { title: string; locked: boolean; active: boolean }[];
      }[];
    };
    expect(
      list.value[0].children.map((row) => [
        row.title.split(' — ').pop(),
        row.locked,
        row.active,
      ]),
    ).toEqual([
      ['Check dependencies', false, true],
      ['Export OTIO', true, true],
      ['Export MOV', true, true],
      ['Export MP4', false, true],
      ['Report result', true, true],
    ]);
    const items = JSON.stringify(list);
    expect(items).not.toContain('aquarium');
    expect(items).not.toContain('Aquarium');
    expect(items).not.toContain('rehearsal');
    expect(items).toContain('Server export');
    expect(await f.request('save_file')).toEqual({ value: true });
    await f.validate();
    expect((await f.step('otio')).result.status).toBe('success');
    expect((await f.step('mov', 'publishing')).result.status).toBe('success');
    expect((await f.step('mp4', 'publishing')).result.status).toBe('success');
    expect(f.calls).toEqual([
      'saveAs',
      `otio:${mov.replace('.mov', '.otio')}`,
      `queue:${mov}`,
      'startQueue',
      `review:${mov}`,
    ]);
    const rejected = await f.step('aquarium', 'finalizing', {
      production: true,
      serverOnly: false,
    });
    expect(rejected.result.message).toContain('Unknown Publisher item');
    expect((await f.step('finish', 'finalizing')).result.message).toContain(
      'Verified MOV, MP4 and OTIO',
    );
    expect(await f.request('save_file')).toEqual({ value: true });
    expect((await f.step('otio')).result.status).toBe('success');
    expect((await f.step('mov', 'publishing')).result.status).toBe('success');
    expect((await f.step('mp4', 'publishing')).result.status).toBe('success');
    expect(f.calls).toHaveLength(5);
    f.files.pop();
    expect((await f.step('finish', 'finalizing')).result.status).toBe('failed');
  });
  function production(
    overrides: {
      registerFile?: (kind: string) => Promise<string>;
      createVersion?: () => Promise<string>;
      upload?: (path: string) => Promise<string>;
      ensureMediaName?: (key: string, path: string) => Promise<void>;
      versionUp?: ProductionOptions['versionUp'];
      reveal?: (path: string) => Promise<void>;
    } = {},
  ) {
    const registered: {
      kind: string;
      path: string;
      version: number;
      comment?: string;
      task: string;
    }[] = [];
    const uploads: string[] = [];
    const versions: { version: number; description: string }[] = [];
    const revealed: string[] = [];
    const journal = new Map<string, string>();
    const f = fixture(
      'full',
      '/test/Campaign_Launch_Online_v004.mov',

      {
        plan: { context, outputVersion: 4 },
        reveal:
          overrides.reveal ??
          (async (path) => {
            revealed.push(path);
          }),
        production: {
          registry: {
            async registerFile(ctx, file, comment) {
              const key = await (overrides.registerFile?.(file.kind) ??
                Promise.resolve(`pf-${file.kind}`));
              registered.push({ ...file, comment, task: ctx.task.id });
              return key;
            },
            async createVersion(_ctx, version, description) {
              versions.push({ version, description });
              return overrides.createVersion?.() ?? 'version-1';
            },
            ensureMediaName: overrides.ensureMediaName ?? (async () => {}),
            async upload(_key, path) {
              const media = await (overrides.upload?.(path) ??
                Promise.resolve(`media:${path}`));
              uploads.push(path);
              return media;
            },
          },
          journal: {
            get: async (key) => journal.get(key) ?? null,
            set: async (key, value) => {
              journal.set(key, value);
            },
          },
          completed: () => true,
          settle: { intervalMs: 0, sleep: async () => {} },
          async versionUp(project, version, closed) {
            const name = 'edit_v004.prproj';
            const saved = overrides.versionUp
              ? await overrides.versionUp(project, version, closed)
              : {
                  id: 'saved-project',
                  name,
                  path: '/server/production/' + name,
                };
            f.calls.push(`saveAs:${version}:${saved.path}`);
            f.plan.project = saved;
            return saved;
          },
        },
      },
    );
    f.host.queue = async (_plan, path) => {
      f.calls.push(`queue:${path}`);
      f.files.push({
        nativePath: path,
        name: path.split('/').pop() ?? '',
        getMetadata: async () => ({ size: 2048 }),
      });
      return true;
    };
    async function publishUntil(last: string) {
      const order: [string, string][] = [
        ['export', 'publishing'],
        ['aquarium', 'finalizing'],
        ['finish', 'finalizing'],
      ];
      expect(await f.request('save_file')).toEqual({ value: true });
      await f.validate();
      const replies: Record<string, { status: string; message: string }> = {};
      for (const [key, phase] of order) {
        replies[key] = (
          await f.step(key, phase, { publishComment: ' Client cut ' })
        ).result;
        if (key === last) break;
      }
      return replies;
    }
    return {
      f,
      registered,
      uploads,
      versions,
      revealed,
      journal,
      publishUntil,
    };
  }

  test('FFmpeg uses the verified MOV once, and a failed encode retries without requeuing AME', async () => {
    const { f } = production();
    await f.validate();
    await f.request('save_file');
    const review = f.host.review;
    f.host.review = async () => {
      throw new Error('FFmpeg failed');
    };
    expect((await f.step('export')).result.status).toBe('failed');
    expect((await f.step('finish', 'finalizing')).result.status).toBe('failed');
    f.host.review = review;
    expect((await f.step('export')).result.status).toBe('success');
    await f.step('export');
    expect(f.calls.filter((c) => c.startsWith('queue:'))).toEqual([
      'queue:/test/Campaign_Launch_Online_v004.mov',
    ]);
    expect(f.calls.filter((c) => c.startsWith('review:'))).toEqual([
      'review:/test/Campaign_Launch_Online_v004.mov',
    ]);
  });
  test('media lost between export and Aquarium blocks registration and automatic re-export', async () => {
    const p = production();
    const replies = await p.publishUntil('export');
    expect(replies.export.status).toBe('success');
    const review = p.f.files.find((file) => file.name.endsWith('.mp4'));
    if (!review) throw new Error('Missing test review');
    review.getMetadata = async () => ({ size: 0 });
    expect((await p.f.step('aquarium', 'finalizing')).result.status).toBe(
      'failed',
    );
    expect((await p.f.step('export')).result.status).toBe('failed');
    expect(p.f.calls.filter((call) => call.startsWith('review:'))).toHaveLength(
      1,
    );
    expect(p.registered).toEqual([]);
    expect(p.versions).toEqual([]);
  });
  test('existing MP4 blocks paired export validation before any submission', async () => {
    const { f } = production();
    f.files.push({
      nativePath: '/test/Campaign_Launch_Online_v004.mp4',
      name: 'Campaign_Launch_Online_v004.mp4',
      getMetadata: async () => ({ size: 1 }),
    });
    expect(
      (await f.step('dependencies', 'validating')).result.message,
    ).toContain('MP4 destination exists');
    expect(f.calls).toEqual([]);
  });
  test('lists only sequence rows with no second workfile save', async () => {
    const { f } = production();
    const payload = (await f.request('publish_items')) as {
      value: {
        id: string;
        title: string;
        phases: string[];
        actions?: { id: string; label: string }[];
        children: { title: string; phases: string[] }[];
      }[];
    };
    expect(payload.value).toHaveLength(1);
    const [sequence] = payload.value;
    expect(sequence.title).toBe('1/1 - Edit — Edit');
    expect(sequence.actions).toEqual([
      { id: 'reveal', label: 'Open render folder' },
    ]);
    expect(sequence.children.map((item) => item.title)).toEqual([
      '1/1 - Edit — Check dependencies',
      '1/1 - Edit — Export Medias',
      '1/1 - Edit — Publish to Aquarium',
      '1/1 - Edit — Report result',
    ]);
    expect(await f.request('configuration')).toMatchObject({
      title: expect.stringContaining(`Panel v${panelVersion}`),
      description: expect.stringContaining(
        'Publish saves edit_v004.prproj first.',
      ),
      features: { comments: true, thumbnails: false },
    });
  });

  test('versions up once before exporting and registering all three files and the Task Version', async () => {
    const p = production();
    const replies = await p.publishUntil('finish');
    for (const [key, result] of Object.entries(replies))
      expect([key, result.status]).toEqual([key, 'success']);
    expect(p.registered).toEqual([
      {
        kind: 'mov',
        path: '/test/Campaign_Launch_Online_v004.mov',
        version: 4,
        comment: 'Client cut',
        task: 't1',
      },
      {
        kind: 'mp4',
        path: '/test/Campaign_Launch_Online_v004.mp4',
        version: 4,
        comment: 'Client cut',
        task: 't1',
      },
      {
        kind: 'otio',
        path: '/test/Campaign_Launch_Online_v004.otio',
        version: 4,
        comment: 'Client cut',
        task: 't1',
      },
    ]);
    expect(p.versions).toEqual([{ version: 4, description: 'Client cut' }]);
    expect(p.uploads).toEqual([
      '/test/Campaign_Launch_Online_v004.mp4',
      '/test/Campaign_Launch_Online_v004.otio',
    ]);
    expect(p.f.calls.slice(0, 2)).toEqual([
      'saveAs:4:/server/production/edit_v004.prproj',
      'otio:/test/Campaign_Launch_Online_v004.otio',
    ]);
    expect(await p.f.request('context')).toMatchObject({
      source_path: '/server/production/edit_v004.prproj',
      full_path: '/server/production/edit_v004.prproj',
    });
    expect(await p.f.request('save_file')).toEqual({ value: true });
    expect(p.f.calls.filter((call) => call.startsWith('save'))).toHaveLength(1);
    // A Desktop Retry never registers or uploads twice.
    expect((await p.f.step('aquarium', 'finalizing')).result.status).toBe(
      'success',
    );
    expect(p.registered).toHaveLength(3);
    expect(p.uploads).toHaveLength(2);
    expect(p.versions).toHaveLength(1);
  });

  test('a missing Version route blocks delivery', async () => {
    const p = production({
      createVersion: async () => {
        throw Object.assign(new Error('Not Found'), { status: 404 });
      },
    });
    const replies = await p.publishUntil('finish');
    expect(replies.aquarium.status).toBe('failed');
    expect(replies.aquarium.message).toContain('Not Found');
    expect(replies.finish.status).toBe('failed');
  });

  test('a failed OTIO attachment retries only OTIO on the same workfile', async () => {
    let fail = true;
    const p = production({
      upload: async (path) => {
        if (fail && path.endsWith('.otio')) throw new Error('Upload rejected');
        return path;
      },
    });
    const results = await p.publishUntil('finish');
    expect(results.aquarium.status).toBe('failed');
    expect(results.finish.status).toBe('failed');
    expect(await p.f.request('save_file')).toEqual({ value: true });
    expect(p.f.calls.filter((call) => call.startsWith('save'))).toHaveLength(1);
    fail = false;
    expect((await p.f.step('aquarium', 'finalizing')).result.status).toBe(
      'success',
    );
    expect((await p.f.step('finish', 'finalizing')).result.status).toBe(
      'success',
    );
    expect(p.versions).toHaveLength(1);
    expect(p.uploads).toHaveLength(2);
    expect(p.registered).toHaveLength(3);
  });

  test('a failed Media name check retries only the missing name without duplicating either attachment', async () => {
    const named: string[] = [];
    const p = production({
      ensureMediaName: async (key, path) => {
        expect(key).toBe(`media:${path}`);
        named.push(path);
        if (path.endsWith('.otio') && named.length === 2)
          throw new Error('Name not retained');
      },
    });
    const replies = await p.publishUntil('finish');
    expect(replies.aquarium.status).toBe('failed');
    expect(replies.aquarium.message).toContain('OTIO Media naming');
    expect(replies.finish.status).toBe('failed');
    expect((await p.f.step('aquarium', 'finalizing')).result.status).toBe(
      'success',
    );
    expect((await p.f.step('finish', 'finalizing')).result.status).toBe(
      'success',
    );
    expect(named).toEqual([...p.uploads, p.uploads[1]]);
    expect(p.uploads).toHaveLength(2);
    expect(p.versions).toHaveLength(1);
    expect(p.registered).toHaveLength(3);
  });

  test('a partial registration failure reports what succeeded and retries only the rest', async () => {
    let fail = true;
    const p = production({
      registerFile: async (kind) => {
        if (kind === 'mp4' && fail) throw new Error('Server busy');
        return `pf-${kind}`;
      },
    });
    const replies = await p.publishUntil('aquarium');
    expect(replies.aquarium.status).toBe('failed');
    expect(replies.aquarium.message).toContain('Registered MOV, OTIO.');
    expect(replies.aquarium.message).toContain('MP4: Server busy');
    expect(p.versions).toHaveLength(0);
    expect(p.uploads).toHaveLength(0);
    fail = false;
    const retry = await p.f.step('aquarium', 'finalizing');
    expect(retry.result.status).toBe('success');
    expect(retry.result.message).toContain('Already registered: MOV, OTIO.');
    expect(p.registered.map((item) => item.kind)).toEqual([
      'mov',
      'otio',
      'mp4',
    ]);
    expect(p.versions).toHaveLength(1);
    expect(p.uploads).toHaveLength(2);
  });

  test('registration refuses to run before the renders are confirmed', async () => {
    const p = production();
    await p.f.validate();
    await p.f.request('save_file');
    const early = await p.f.step('aquarium', 'finalizing');
    expect(early.result.status).toBe('failed');
    expect(early.result.message).toContain('Wait for the renders first');
    expect(p.registered).toEqual([]);
  });

  test('failed or misdirected Save As blocks export and cannot issue another uncertain save', async () => {
    for (const cancelled of [true, false]) {
      let attempts = 0;
      const p = production({
        versionUp: async (project) => {
          attempts++;
          if (cancelled) throw new Error('Save cancelled.');
          return { ...project, path: '/wrong/edit_v004.prproj' };
        },
      });
      await p.f.validate();
      expect(attempts).toBe(0);
      expect(await p.f.request('save_file')).toEqual({ value: false });
      expect(await p.f.request('save_file')).toEqual({ value: false });
      expect(attempts).toBe(1);
      expect((await p.f.step('export')).result.status).toBe('failed');
      expect(p.f.calls.some((call) => call.startsWith('otio:'))).toBe(false);
    }
  });

  test('two sequences use the same verified project after Save As, including on retry', async () => {
    const { f } = production();
    const second = {
      ...f.plan,
      sequence: { ...f.plan.sequence, id: 'other' },
      outputPath: '/test/Other_Edit_Online_v004.mov',
    };
    const options = {
      plans: [f.plan, second],
      root: f.root,
      folder: f.folder,
      preset: f.preset,
      host: f.host,
      production: f.production,
      report: (text: string) => f.messages.push(text),
    };
    const session = f.session as unknown as BridgeSession;
    expect(() =>
      attachPublisher(session, {
        ...options,
        plans: [f.plan, { ...second, outputVersion: 5 }],
      }),
    ).toThrow('match');
    f.host.inspect = async () => ({
      ...f.plan.project,
      activeSequenceId: null,
      sequences: [f.plan.sequence, second.sequence],
    });
    const observed: string[] = [];
    const queue = f.host.queue;
    f.host.queue = async (plan, path) => {
      observed.push(plan.project.path);
      return queue(plan, path);
    };
    const { runs } = attachPublisher(session, options);
    expect(await f.request('save_file')).toEqual({ value: true });
    for (const [phase, key] of [
      ['validating', 'dependencies'],
      ['publishing', 'export'],
    ]) {
      for (const run of runs) {
        const response = await f.request('publish', {
          item: `${run.id}:${key}`,
          phase,
        });
        expect(response).toMatchObject({
          result: { status: 'success' },
          context: {
            premiereRehearsal: {
              sourcePath: '/server/production/edit_v004.prproj',
            },
          },
        });
      }
    }
    expect(await f.request('save_file')).toEqual({ value: true });
    expect(f.calls.filter((call) => call.startsWith('save'))).toHaveLength(1);
    expect(observed).toEqual([
      '/server/production/edit_v004.prproj',
      '/server/production/edit_v004.prproj',
    ]);
  });

  test('production refuses existing media even when Desktop requests overwrite', async () => {
    const p = production();
    let deleted = 0;
    p.f.files.push({
      nativePath: '/test/Campaign_Launch_Online_v004.mov',
      name: 'Campaign_Launch_Online_v004.mov',
      getMetadata: async () => ({ size: 5 }),
      delete: async () => {
        deleted++;
        p.f.files.splice(
          p.f.files.findIndex((file) => file.name.endsWith('.mov')),
          1,
        );
      },
    });
    const blocked = await p.f.step('dependencies', 'validating');
    expect(blocked.result.message).toContain('Resolve a new version');
    const allowed = await p.f.step('dependencies', 'validating', {
      overwriteFlag: true,
    });
    expect(allowed.result.status).toBe('failed');
    expect(deleted).toBe(0);
  });

  test('run_action opens the render folder; unknown actions answer false', async () => {
    const p = production();
    const id = p.f.id;
    expect(
      await p.f.request('run_action', { item: id, action: 'reveal' }),
    ).toEqual({
      value: true,
    });
    expect(p.revealed).toEqual(['/test']);
    expect(
      await p.f.request('run_action', { item: id, action: 'nope' }),
    ).toEqual({
      value: false,
    });
  });

  test('has_filename answers false instead of closing the room when the source changed', async () => {
    const p = production();
    p.f.host.inspect = async () => null;
    expect(await p.f.request('has_filename')).toEqual({ value: false });
  });
});
