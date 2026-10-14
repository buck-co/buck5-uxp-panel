import { expect, test } from 'bun:test';
import { createClient } from '@buck5/uxp-client';
import {
  changeEdit,
  resolveMappingContext,
  restoreSequenceMapping,
} from '../src/publisher/assignments';
import {
  contextApi,
  EDIT_HIERARCHY_QUERY,
  normalizeEdits,
} from '../src/publisher/context';
import { renderPathSuffix } from '../src/publisher/paths';

const raw = {
  editKey: 'edit1',
  editName: 'Main_Edit',
  editGroup: [{ editGroupKey: 'group1', editGroupName: 'Campaign' }],
  tasks: [{ taskKey: 'task1', taskName: 'Edit' }],
};
const project = { id: 'project', name: 'ProjectA', type: 'Project' };
test('one generated rooted request includes aliases and returns normalized entities', async () => {
  const calls: { url: string; body: unknown }[] = [];
  const client = createClient({
    baseUrl: 'http://localhost:1',
    fetch: (async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify([raw]), {
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch,
  });
  const edits = await contextApi.edits(client, 'production-key');
  expect(calls).toEqual([
    {
      url: 'http://localhost:1/advanced/traverse/production-key',
      body: EDIT_HIERARCHY_QUERY,
    },
  ]);
  expect(edits).toEqual([
    {
      id: 'edit1',
      name: 'Main_Edit',
      type: 'Edit',
      editGroup: { id: 'group1', name: 'Campaign', type: 'Group' },
      tasks: [{ id: 'task1', name: 'Edit', type: 'Task' }],
    },
  ]);
});
test('normalization sorts, keeps same-name IDs distinct, coerces numeric keys and rejects conflicts', () => {
  const edits = normalizeEdits([
    { ...raw, editKey: 42, editName: 'Z' },
    {
      ...raw,
      tasks: [
        { taskKey: 2, taskName: 'Z' },
        { taskKey: 3, taskName: 'A' },
        { taskKey: 4, taskName: 'A' },
      ],
    },
  ]);
  expect(edits.map((edit) => edit.id)).toEqual(['edit1', '42']);
  expect(edits[0].tasks.map((task) => task.id)).toEqual(['3', '4', '2']);
  expect(normalizeEdits([raw, raw])).toHaveLength(1);
  expect(() => normalizeEdits([raw, { ...raw, editName: 'Conflict' }])).toThrow(
    'conflicting',
  );
  for (const value of [
    {},
    [{ ...raw, tasks: {} }],
    [{ ...raw, editGroup: {} }],
    [{ ...raw, editKey: '' }],
  ])
    expect(() => normalizeEdits(value)).toThrow();
  expect(normalizeEdits([{ ...raw, tasks: null }])[0].tasks).toEqual([]);
});
test('missing and ambiguous Groups are excluded with diagnostics', () => {
  const warnings: string[] = [];
  expect(
    normalizeEdits(
      [
        { ...raw, editGroup: [] },
        {
          ...raw,
          editGroup: [
            ...raw.editGroup,
            { editGroupKey: 'other', editGroupName: 'Other' },
          ],
        },
      ],
      (warning) => warnings.push(warning),
    ),
  ).toEqual([]);
  expect(warnings).toHaveLength(2);
});
test('restore uses IDs; stale tasks clear independently and changed Edits always clear Task', () => {
  const edits = normalizeEdits([raw]);
  expect(
    restoreSequenceMapping(edits, { editId: 'edit1', taskId: 'task1' }),
  ).toEqual({ editId: 'edit1', taskId: 'task1' });
  expect(
    restoreSequenceMapping(edits, { editId: 'edit1', taskId: 'stale' }),
  ).toEqual({ editId: 'edit1', taskId: null });
  expect(
    restoreSequenceMapping(edits, { editId: 'stale', taskId: 'task1' }),
  ).toEqual({ editId: null, taskId: null });
  expect(changeEdit('new')).toEqual({ editId: 'new', taskId: null });
  edits[0].name = 'Renamed';
  expect(
    resolveMappingContext(project, edits, { editId: 'edit1', taskId: 'task1' })
      .edit.name,
  ).toBe('Renamed');
  expect(() =>
    resolveMappingContext(project, edits, {
      editId: 'edit1',
      taskId: 'foreign',
    }),
  ).toThrow('belonging');
});
test('grouped paths retain app token, names, numeric padding, and existing sanitation', () => {
  const context = resolveMappingContext(project, normalizeEdits([raw]), {
    editId: 'edit1',
    taskId: 'task1',
  });
  expect(
    `/buck/work/current/ProjectA${renderPathSuffix(context, 'mov', '12')}`,
  ).toBe(
    '/buck/work/current/ProjectA/Production/edits/Campaign/Main_Edit/Edit/ppro/render/Main_Edit_Edit_v012/Main_Edit_Edit_v012.mov',
  );
  expect(
    renderPathSuffix(
      { ...context, editGroup: { ...context.editGroup, name: 'Campaign/A' } },
      'MOV',
      '*',
    ),
  ).toContain('/Campaign_A/');
  expect(() => renderPathSuffix(context, 'mov', 'v012')).toThrow('version');
  expect(() =>
    renderPathSuffix(
      { ...context, editGroup: { ...context.editGroup, id: '' } },
      'mov',
      '1',
    ),
  ).toThrow('Group');
});
