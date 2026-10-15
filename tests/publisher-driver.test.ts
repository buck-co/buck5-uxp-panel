import { describe, expect, test } from 'bun:test';
import type { BridgeSession } from '../src/connection/bridge';
import {
  auditDependencies,
  type DependencyClip,
  type DependencySequence,
  scanSequenceDependencies,
} from '../src/publisher/dependencies';
import { attachPublisher, type PublishHost } from '../src/publisher/publisher';
import type {
  ExportFolder,
  HostExportPlan,
  PickedFile,
} from '../src/publisher/types';

function fixture(
  range: 'full' | 'in-out' = 'full',
  outputPath?: string,
  previewPresetPath?: string,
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
      width: 1920,
      height: 1080,
    },
    range,
    presetPath: '/preset.mov.epr',
    previewPresetPath,
    outputFolder: '/test',
    outputPath,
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
    extension: async (value) =>
      value.presetPath === previewPresetPath ? 'mp4' : 'mov',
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
    queue: async (_plan, path) => {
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
    host,
    report: (message) => messages.push(message),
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
    for (const key of ['selection', 'dependencies', 'destination']) {
      const r = await step(key, 'validating');
      expect(r.result.status).toBe('success');
    }
  };
  return {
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
  };
}
describe('Desktop Publisher: one sequence', () => {
  test('queues independent MOV and MP4 timeline jobs without waiting for render completion', async () => {
    const f = fixture(
      'full',
      '/test/Edit_Online_v003.mov',
      '/presets/BUCK_H264_10Mbps.epr',
    );
    const jobs: { plan: HostExportPlan; path: string }[] = [];
    f.host.queue = async (plan, path) => {
      jobs.push({ plan, path });
      return true;
    };
    await f.validate();
    await f.request('save_file');
    await f.step('otio');
    expect((await f.step('ame')).result.status).toBe('success');
    const reply = await f.step('preview');
    expect(reply.result.status).toBe('success');
    expect(jobs.map((job) => job.path)).toEqual([
      '/test/Edit_Online_v003.mov',
      '/test/Edit_Online_v003.mp4',
    ]);
    expect(jobs[1].plan.sequence).toEqual(jobs[0].plan.sequence);
    expect(jobs[1].plan.range).toBe(jobs[0].plan.range);
    expect(jobs[1].plan.presetPath).toBe('/presets/BUCK_H264_10Mbps.epr');
    expect(jobs[0].plan.presetPath).toBe('/preset.mov.epr');
    expect(reply.context.premiereRehearsal).toMatchObject({
      queued: true,
      previewQueued: true,
    });
    await f.step('ame');
    await f.step('preview');
    expect(jobs).toHaveLength(2);
  });
  test('uncertain MP4 submission preserves MOV status and is not submitted again', async () => {
    const f = fixture(
      'full',
      '/test/Edit_v003.mov',
      '/presets/BUCK_H264_10Mbps.epr',
    );
    await f.validate();
    await f.request('save_file');
    await f.step('otio');
    await f.step('ame');
    let attempts = 0;
    f.host.queue = async () => {
      attempts++;
      throw new Error('Connection lost');
    };
    expect((await f.step('preview')).result.status).toBe('failed');
    const retry = await f.step('preview');
    expect(retry.result.status).toBe('failed');
    expect(retry.context.premiereRehearsal).toMatchObject({
      queued: true,
      previewQueued: false,
      previewAttempted: true,
    });
    expect(attempts).toBe(1);
  });
  test('existing MP4 blocks paired export validation before any submission', async () => {
    const f = fixture(
      'full',
      '/test/Edit_v003.mov',
      '/presets/BUCK_H264_10Mbps.epr',
    );
    f.files.push({
      nativePath: '/test/Edit_v003.mp4',
      name: 'Edit_v003.mp4',
      getMetadata: async () => ({ size: 1 }),
    });
    expect(
      (await f.step('destination', 'validating')).result.message,
    ).toContain('MP4 destination exists');
    expect(f.calls).toEqual([]);
  });
  test('uses the resolved Edit/task/version for both video and OTIO', async () => {
    const f = fixture('full', '/test/Trailer_Previs_v013.mov');
    await f.validate();
    await f.request('save_file');
    expect((await f.step('otio')).result.status).toBe('success');
    expect((await f.step('ame')).result.status).toBe('success');
    expect(f.calls).toEqual([
      'save',
      'otio:/test/Trailer_Previs_v013.otio',
      'queue:/test/Trailer_Previs_v013.mov',
    ]);
  });
  test('executes actual phase payloads in order, skips Aquarium and keeps shared context', async () => {
    const f = fixture();
    const payload = (await f.request('publish_items')) as {
      value: {
        children: {
          title: string;
          phases: string[];
          children: { title: string }[];
        }[];
      }[];
    };
    expect(payload.value[0].children).toHaveLength(7);
    const aquarium = payload.value[0].children[5];
    expect(aquarium.title).toBe('1/1 - Edit — Publish to Aquarium');
    expect(aquarium.phases).toEqual([]);
    expect(aquarium.children.map((item) => item.title)).toEqual([
      '1/1 - Edit — Create Aquarium Version',
      '1/1 - Edit — Upload OTIO to Aquarium',
      '1/1 - Edit — Make preview MP4',
      '1/1 - Edit — Upload preview file to Aquarium',
    ]);
    await f.validate();
    expect(f.calls).toEqual([]);
    expect(await f.request('is_saved')).toEqual({ value: false });
    expect(await f.request('save_file')).toEqual({ value: true });
    let context: Record<string, unknown> = {
      publishComment: 'preserved',
      anotherDriver: { flag: true },
    };
    for (const key of [
      'otio',
      'ame',
      'register',
      'upload',
      'preview',
      'uploadPreview',
      'finish',
    ]) {
      const result = await f.step(
        key,
        key === 'finish' ? 'finalizing' : 'publishing',
        context,
      );
      expect(result.result.status).toBe(
        ['register', 'upload', 'preview', 'uploadPreview'].includes(key)
          ? 'skipped'
          : 'success',
      );
      context = result.context;
      expect(context.publishComment).toBe('preserved');
      expect(context.anotherDriver).toEqual({ flag: true });
    }
    expect(f.calls[0]).toBe('save');
    expect(f.calls[1].replace(/^otio:/, '').replace(/\.otio$/, '')).toBe(
      f.calls[2].replace(/^queue:/, '').replace(/\.mov$/, ''),
    );
    expect(f.messages.at(-1)).toContain('Check Media Encoder for completion');
    await f.step('ame');
    expect(f.calls.filter((call) => call.startsWith('queue:'))).toHaveLength(1);
  });
  test('rejects phase spoofing and does not trust an incoming successful run context', async () => {
    const f = fixture();
    expect((await f.step('ame', 'validating')).result.status).toBe('failed');
    expect(
      (
        await f.step('ame', 'publishing', {
          premiereRehearsal: { saved: true, otioVerified: true },
        })
      ).result.status,
    ).toBe('failed');
    expect(f.calls).toEqual([]);
  });
  test('blocks missing capabilities, partial range, bad presets, stale source and outside media before export', async () => {
    expect(
      (await fixture('in-out').step('selection', 'validating')).result.status,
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
      const result = await f.step(
        problem === 'preset'
          ? 'destination'
          : problem === 'media'
            ? 'dependencies'
            : 'selection',
        'validating',
      );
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
    expect((await f.step('otio')).result.status).toBe('failed');
    f.host.save = async () => {};
    await f.request('save_file');
    f.host.otio = async () => false;
    expect((await f.step('otio')).result.status).toBe('failed');
    expect((await f.step('ame')).result.status).toBe('failed');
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
      expect((await f.step('otio')).result.status).toBe('failed');
      expect((await f.step('otio')).result.status).toBe('failed');
      expect((await f.step('ame')).result.status).toBe('failed');
      expect(exports).toBe(1);
      expect(f.calls).toEqual(['save']);
    }
  });
  test('uncertain queue outcomes cannot enqueue again on Desktop Retry', async () => {
    const f = fixture();
    await f.validate();
    await f.request('save_file');
    await f.step('otio');
    let requests = 0;
    f.host.queue = async () => {
      requests++;
      throw new Error('connection lost after dispatch');
    };
    expect((await f.step('ame')).result.status).toBe('failed');
    expect((await f.step('ame')).result.message).toContain('uncertain');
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
    const first = f.step('otio');
    await ready;
    expect((await f.step('otio')).result.message).toContain('already running');
    f.session.closed = true;
    release(false);
    await first;
    expect((await f.step('ame')).result.message).toContain('closed');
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
        item: `${roots[0].id}:ame`,
        phase: 'publishing',
        context,
      })) as Reply;
      expect(repeated.result.message).toContain('Already submitted once');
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
      item: `${roots[1].id}:ame`,
      phase: 'publishing',
    })) as Reply;
    expect(ame.result.status).toBe('success');
    expect(last?.result.status).not.toBe('failed');
    expect(f.messages.join('\n')).toContain('queue was not started');
    expect(f.calls.filter((call) => call.startsWith('queue:'))).toHaveLength(2);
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
      for (const key of ['selection', 'dependencies', 'destination']) {
        const reply = (await f.request('publish', {
          item: `${root.id}:${key}`,
          phase: 'validating',
        })) as Reply;
        expect(reply.result.status).toBe('success');
      }
    }
    const step = async (index: number, key: string) =>
      (await f.request('publish', {
        item: `${roots[index].id}:${key}`,
        phase: 'publishing',
      })) as Reply;
    expect((await step(0, 'otio')).result.status).toBe('success');
    expect((await step(0, 'ame')).result.status).toBe('success');
    expect((await step(1, 'otio')).result.status).toBe('failed');
    expect((await step(1, 'ame')).result.status).toBe('failed');
    expect((await step(0, 'ame')).result.status).toBe('success');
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
