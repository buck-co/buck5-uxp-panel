import { expect, test } from 'bun:test';
import {
  buildPlans,
  buildSequenceRows,
  defaultPreset,
  findPreviewPreset,
  resolveDestinations,
} from '../src/publisher/plan';
import type {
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
    listPresets: async () => [
      preset('BUCK_Prores422HQ.epr'),
      preset('BUCK_H264_10Mbps.epr'),
    ],
    pickFolder: async () => null,
    findFolder: async () => null,
    resolveFolder: async (path) => {
      granted.push(path);
      return { nativePath: path, getEntries: async () => [] };
    },
  };
}

test('presets: ProRes 422 HQ is the default and the MP4 preview preset is required', async () => {
  expect(
    defaultPreset([preset('a.epr'), preset('BUCK_Prores422HQ.epr')])?.name,
  ).toBe('BUCK_Prores422HQ.epr');
  expect(defaultPreset([preset('a.epr')])).toBeNull();
  expect(await findPreviewPreset(files())).toBe(
    '/presets/BUCK_H264_10Mbps.epr',
  );
  const empty = {
    ...files(),
    listPresets: async () => [preset('BUCK_H264_10Mbps.epr', 0)],
  };
  await expect(findPreviewPreset(empty)).rejects.toThrow(
    'BUCK_H264_10Mbps.epr',
  );
});

test('rows keep this session’s choices and restore stored mappings for new sequences', async () => {
  const reads: string[] = [];
  const { rows, warnings } = await buildSequenceRows(
    [sequence('kept'), sequence('stored', 'Cut_v004'), sequence('broken')],
    edits,
    { kept: { sequenceId: 'kept', editId: 'e2', taskId: 't2', version: '7' } },
    async (id) => {
      reads.push(id);
      if (id === 'broken') throw new Error('Schema unavailable');
      return { editId: 'e1', taskId: 't1' };
    },
  );
  expect(reads).toEqual(['stored', 'broken']);
  expect(rows.kept).toMatchObject({ editId: 'e2', taskId: 't2', version: '7' });
  expect(rows.stored).toMatchObject({
    editId: 'e1',
    taskId: 't1',
    version: '4',
  });
  expect(rows.broken).toMatchObject({ editId: '', taskId: '' });
  expect(warnings).toEqual(['broken: Schema unavailable']);
});

test('destinations: one per sequence, versions fetched once per task, duplicates rejected', async () => {
  const fetched: string[] = [];
  const results: Record<string, string> = {};
  const rows = {
    a: { sequenceId: 'a', editId: 'e1', taskId: 't1', version: '' },
    b: { sequenceId: 'b', editId: 'e1', taskId: 't1', version: '20' },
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
      a: { sequenceId: 'a', editId: 'e1', taskId: 't1', version: '' },
      b: { sequenceId: 'b', editId: 'e2', taskId: 't2', version: '' },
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
    preset: preset('BUCK_Prores422HQ.epr'),
    previewPresetPath: '/presets/BUCK_H264_10Mbps.epr',
    fallbackFolder: fallback,
    range: 'in-out',
  });
  expect(plans.map((plan) => plan.context?.edit.name)).toEqual(['Main', 'Alt']);
  expect(plans.every((plan) => plan.range === 'in-out')).toBe(true);
  expect(plans[0].outputFolder).toBe(granted[0]);
  expect(folders.get('b')?.nativePath).toBe(granted[1]);
  expect(plans[0].outputPath?.endsWith('Main_Edit_v001.mov')).toBe(true);
  expect(() =>
    buildPlans({
      project,
      ids: ['missing'],
      destinations,
      preset: preset('x.epr'),
      previewPresetPath: '',
      fallbackFolder: fallback,
      range: 'full',
    }),
  ).toThrow('Refresh Publisher');
});
