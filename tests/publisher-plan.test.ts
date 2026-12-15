import { expect, test } from 'bun:test';
import { prepareDelivery } from '../src/publisher/delivery';
import {
  assertSelection,
  masterFiles,
  resolveMasters,
} from '../src/publisher/masters';
import {
  batchDestinations,
  batchVersion,
  buildPlans,
  buildSequenceRows,
  resolveDestinations,
} from '../src/publisher/plan';
import type {
  ExportFolder,
  PickedFile,
  PublisherEdit,
  PublisherFiles,
  SequenceInfo,
  SourceProject,
} from '../src/publisher/types';

const production = { id: 'p', name: 'Project', type: 'Project' };
const group = { id: 'g', name: 'Campaign', type: 'Group' };
const edits: PublisherEdit[] = [
  {
    id: 'e1',
    name: 'Main',
    type: 'Edit',
    editGroup: group,
    tasks: [{ id: 't1', name: 'Edit', type: 'Task' }],
  },
  {
    id: 'e2',
    name: 'Alt',
    type: 'Edit',
    editGroup: group,
    tasks: [{ id: 't2', name: 'Conform', type: 'Task' }],
  },
];
const sequence = (id: string, name = id): SequenceInfo => ({
  id,
  name,
  endTicks: '254016000000',
  inTicks: '0',
  outTicks: '254016000000',
  timebase: '10584000000',
  width: 1920,
  height: 1080,
});
const preset = (name: string, size = 10): PickedFile => ({
  name,
  nativePath: `/presets/${name}`,
  getMetadata: async () => ({ size }),
});
const projectRoot = '/buck/work/current/Project';
function files(granted: string[] = []): PublisherFiles {
  return {
    projectFolder: async () => ({
      nativePath: projectRoot,
      getEntries: async () => [],
    }),
    pickPreset: async () => null,
    listPresets: async () =>
      Object.values(masterFiles).map((name) => preset(name)),
    pickFolder: async () => null,
    findFolder: async () => null,
    resolveFolder: async (path) => {
      granted.push(path);
      return { nativePath: path, getEntries: async () => [] };
    },
  };
}

test('master presets inherit and override independently with no H.264 EPR dependency', async () => {
  const list = await files().listPresets();
  const result = resolveMasters(
    ['a', 'b', 'c'],
    'hq',
    { b: 'rgb', c: 'alpha' },
    list,
  );
  expect([...result.values()].map((file) => file.name)).toEqual(
    Object.values(masterFiles),
  );
  expect(() => resolveMasters(['a'], 'alpha', {}, list.slice(0, 2))).toThrow(
    'Missing preset',
  );
  expect(() => resolveMasters(['a'], 'hq', {}, [...list, list[0]])).toThrow(
    'Duplicate preset',
  );
  expect(resolveMasters(['a'], 'hq', {}, list.slice(0, 1)).size).toBe(1);
});

test('handoff refuses a changed selection even with matching sequence names', () => {
  const source = {
    id: 'p',
    name: 'p',
    path: '/p',
    sequences: [sequence('1', 'A')],
    activeSequenceId: null,
  };
  expect(() =>
    assertSelection(source, { ...source, sequences: [sequence('2', 'A')] }),
  ).toThrow('selection');
  expect(() => assertSelection(source, { ...source, path: '/q' })).toThrow(
    'selection',
  );
});
test('rows keep this session’s choices and restore stored mappings for new sequences', async () => {
  const reads: string[] = [];
  const { rows, warnings } = await buildSequenceRows(
    [sequence('kept'), sequence('stored', 'Cut_v004'), sequence('broken')],
    edits,
    {
      kept: {
        sequenceId: 'kept',
        creativeId: 'g',
        editId: 'e2',
        taskId: 't2',
        version: '7',
      },
    },
    async (id) => {
      reads.push(id);
      if (id === 'broken') throw new Error('Schema unavailable');
      return { creativeId: null, editId: 'e1', taskId: 't1' };
    },
  );
  expect(reads).toEqual(['stored', 'broken']);
  expect(rows.kept).toMatchObject({ editId: 'e2', taskId: 't2', version: '7' });
  // Stored before Creatives existed: the Creative comes from the Edit.
  expect(rows.stored).toMatchObject({
    creativeId: 'g',
    editId: 'e1',
    taskId: 't1',
    version: '4',
  });
  expect(rows.broken).toMatchObject({
    creativeId: '',
    editId: '',
    taskId: '',
  });
  expect(warnings).toEqual(['broken: Schema unavailable']);
});

test('destinations: one per sequence, versions fetched once per task, duplicates rejected', async () => {
  const fetched: string[] = [];
  const results: Record<string, string> = {};
  const rows = {
    a: {
      sequenceId: 'a',
      creativeId: 'g',
      editId: 'e1',
      taskId: 't1',
      version: '',
    },
    b: {
      sequenceId: 'b',
      creativeId: 'g',
      editId: 'e1',
      taskId: 't1',
      version: '20',
    },
  };
  const input = {
    production,
    edits,
    rows,
    ids: ['a', 'b'],
    sequenceName: (id: string) => `Seq ${id}`,
    versions: async (taskId: string) => {
      fetched.push(taskId);
      return [3];
    },
    files: files(),
    onResult: (id: string, text: string) => {
      results[id] = text;
    },
  };
  const destinations = await resolveDestinations(input);
  expect(fetched).toEqual(['t1']);
  expect(destinations.get('a')?.output.version).toBe(4);
  expect(destinations.get('b')?.output.version).toBe(20);
  expect(results.a).toStartWith('v004 — ');
  rows.b.version = '';
  await expect(resolveDestinations(input)).rejects.toThrow(
    'Seq b: Resolve render destination: Another selected sequence targets this same file.',
  );
  rows.b.version = 'x';
  await expect(resolveDestinations(input)).rejects.toThrow('positive integer');
  expect(results.b).toStartWith('Validate sequence mapping:');
});

test('one shared number follows the highest workfile, render folder or Aquarium version without changing the preview inputs', async () => {
  const store = files();
  store.findFolder = async (path) => ({
    nativePath: path,
    getEntries: async () =>
      path.includes('/Main/') ? [preset('Campaign_Main_Edit_v007')] : [],
  });
  const candidates = await resolveDestinations({
    production,
    edits,
    ids: ['a', 'b'],
    files: store,
    rows: {
      a: {
        sequenceId: 'a',
        creativeId: 'g',
        editId: 'e1',
        taskId: 't1',
        version: '',
      },
      b: {
        sequenceId: 'b',
        creativeId: 'g',
        editId: 'e2',
        taskId: 't2',
        version: '',
      },
    },
    sequenceName: (id) => id,
    versions: async (task) => (task === 't2' ? [12] : [1]),
  });
  expect(batchVersion(candidates, 4, 'v012').error).toContain('v013');
  expect(batchVersion(candidates, 18, '17').error).toContain('v018');
  expect(batchVersion(candidates, 4, 'V020')).toEqual({
    automatic: 13,
    version: 20,
    error: '',
  });
  const shared = batchDestinations(candidates, 4);
  expect(shared.get('a')?.output.path).toEndWith(
    '/Campaign_Main_Edit_v013/Campaign_Main_Edit_v013.mov',
  );
  expect(shared.get('b')?.output.filename).toBe(
    'Campaign_Alt_Conform_v013.mov',
  );
  expect([...shared.values()].map((d) => d.output.version)).toEqual([13, 13]);
  expect(
    [...batchDestinations(candidates, 18).values()].map(
      (d) => d.output.version,
    ),
  ).toEqual([18, 18]);
  expect(
    [...batchDestinations(candidates, 18, 3).values()].map(
      (d) => d.output.version,
    ),
  ).toEqual([3, 3]);
  candidates.delete('b');
  expect(batchDestinations(candidates, 4).get('a')?.output.version).toBe(8);
});

test('manual batch versions accept padded numbers and never silently revert to auto', () => {
  for (const input of [
    '',
    ' ',
    '0',
    '-2',
    'v',
    '3.5',
    '2e3',
    'v1a',
    '9007199254740992',
  ]) {
    const choice = batchVersion(new Map(), 2, input);
    expect(choice.version).toBeUndefined();
    expect(choice.error).toContain('positive whole');
  }
  for (const input of ['2', '002', 'v002', ' V002 '])
    expect(batchVersion(new Map(), 2, input).version).toBe(2);
  expect(batchVersion(new Map(), 2).version).toBe(2);
});

test('plans carry each sequence’s context, destination and granted folder', async () => {
  const granted: string[] = [];
  const project: SourceProject = {
    id: 'proj',
    name: 'Cut.prproj',
    path: '/buck/Cut.prproj',
    activeSequenceId: null,
    sequences: [sequence('a'), sequence('b')],
  };
  const destinations = await resolveDestinations({
    production,
    edits,
    rows: {
      a: {
        sequenceId: 'a',
        creativeId: 'g',
        editId: 'e1',
        taskId: 't1',
        version: '',
      },
      b: {
        sequenceId: 'b',
        creativeId: 'g',
        editId: 'e2',
        taskId: 't2',
        version: '',
      },
    },
    ids: ['a', 'b'],
    sequenceName: (id) => id,
    versions: async () => [],
    files: files(granted),
    materialize: true,
  });
  expect(granted).toHaveLength(2);
  const fallback = { nativePath: projectRoot, getEntries: async () => [] };
  const { plans, folders } = buildPlans({
    project,
    ids: ['a', 'b'],
    destinations,
    preset: preset(masterFiles.hq),
    masters: resolveMasters(
      ['a', 'b'],
      'hq',
      { b: 'alpha' },
      await files().listPresets(),
    ),

    fallbackFolder: fallback,
    range: 'in-out',
  });
  expect(plans.map((plan) => plan.context?.edit.name)).toEqual(['Main', 'Alt']);
  expect(plans.every((plan) => plan.range === 'in-out')).toBe(true);
  expect(plans.map((item) => item.presetPath)).toEqual([
    '/presets/' + masterFiles.hq,
    '/presets/' + masterFiles.alpha,
  ]);
  expect(plans[0].outputFolder).toBe(granted[0]);
  expect(folders.get('b')?.nativePath).toBe(granted[1]);
  expect(plans[0].outputPath?.endsWith('Main_Edit_v001.mov')).toBe(true);
  expect(() =>
    buildPlans({
      project,
      ids: ['missing'],
      destinations,
      preset: preset('x.epr'),

      fallbackFolder: fallback,
      range: 'full',
    }),
  ).toThrow('Refresh Publisher');
});

test('Desktop review reserves no folder until execution and rehearses outside production', async () => {
  const writes: string[] = [];
  const adapter = files();
  const targets = await resolveDestinations({
    production,
    edits,
    rows: {
      a: {
        sequenceId: 'a',
        creativeId: 'g',
        editId: 'e1',
        taskId: 't1',
        version: '',
      },
      b: {
        sequenceId: 'b',
        creativeId: 'g',
        editId: 'e2',
        taskId: 't2',
        version: '',
      },
    },
    ids: ['a', 'b'],
    sequenceName: (id) => id,
    versions: async () => [],
    files: adapter,
  });
  const folder = (nativePath: string): ExportFolder => ({
    nativePath,
    getEntries: async () => [],
    async createFolder(name) {
      const child = `${nativePath}/${name}`;
      expect(writes).not.toContain(child);
      writes.push(child);
      return folder(child);
    },
  });
  const rehearsal = folder('/local/Publish Test #1');
  adapter.findFolder = adapter.resolveFolder = async () => {
    throw new Error('Rehearsal cannot reopen a folder via URL');
  };
  prepareDelivery(targets, adapter, rehearsal);
  const output = targets.get('a')?.output;
  const second = targets.get('b')?.output;
  expect(output?.path).toStartWith('/local/Publish Test #1/BUCK5 Rehearsal ');
  expect(await output?.folder?.getEntries()).toEqual([]);
  expect(writes).toEqual([]);
  await Promise.all([output?.folder?.prepare?.(), second?.folder?.prepare?.()]);
  const count = writes.length;
  await output?.folder?.prepare?.();
  expect(writes).toHaveLength(count);
  expect(
    writes.filter((path) => path.endsWith('/render/Campaign')),
  ).toHaveLength(1);
  for (const item of [output, second]) {
    expect(writes).toContain(item?.folder?.nativePath ?? '');
    expect(item?.path).toBe(`${item?.folder?.nativePath}/${item?.filename}`);
  }
});
