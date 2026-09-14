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
      sequence: item('Sequence', 's'),
      shot: item('Shot', 'sh'),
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
  test('validates task ancestry using API data instead of accepting a typed key', async () => {
    const f = fixture();
    let bad = false;
    const client = createClient({
      baseUrl: 'http://localhost:1',
      fetch: (async (_url: string | URL | Request) =>
        new Response(
          JSON.stringify(
            Object.values(f.plan.context).map((value) => ({
              _key: bad && value.type === 'Shot' ? 'wrong' : value.id,
              type: value.type,
              data: { name: value.name },
            })),
          ),
          { headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });
    expect(await contextApi.validate(client, f.plan.context)).toEqual(
      f.plan.context,
    );
    bad = true;
    await expect(contextApi.validate(client, f.plan.context)).rejects.toThrow(
      'does not belong',
    );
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
