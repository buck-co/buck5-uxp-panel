import {
  type Client,
  postAdvancedTraverseByKey,
  postTemplatesResolve,
} from '@buck5/uxp-client';
import type { LaunchContext } from '../connection/launch-context';
import { resolveMappingContext } from './assignments';
import type { EditContext, Entity, PublisherEdit } from './types';

export interface RawEditTask {
  taskKey: string | number;
  taskName: string;
}
export interface RawEditGroup {
  editGroupKey: string | number;
  editGroupName: string;
}
export interface RawEditDefinition {
  editKey: string | number;
  editName: string;
  editGroup: RawEditGroup[];
  tasks: RawEditTask[];
}
export const EDIT_HIERARCHY_QUERY = {
  query: "# -($Child, 3)> item.type == 'Edit' VIEW $view",
  aliases: {
    view: {
      editKey: 'item._key',
      editName: 'item.data.name',
      editGroup: "# <($Child, 1)- item.type == 'Group' VIEW $editGroupView",
      tasks: "# -($Child, 2)> item.type == 'Task' VIEW $taskView",
    },
    taskView: { taskKey: 'item._key', taskName: 'item.data.name' },
    editGroupView: {
      editGroupKey: 'item._key',
      editGroupName: 'item.data.name',
    },
  },
};
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('BUCK5 returned malformed Editorial data.');
  return value as Record<string, unknown>;
}
function entity(id: unknown, name: unknown, type: string): Entity {
  if (
    !(
      (typeof id === 'string' && id.trim()) ||
      (typeof id === 'number' && Number.isSafeInteger(id))
    ) ||
    typeof name !== 'string' ||
    !name.trim()
  )
    throw new Error(`BUCK5 returned an invalid ${type} key or name.`);
  return { id: String(id), name, type };
}
function unique<T extends Entity>(values: T[]): T[] {
  const byId = new Map<string, T>();
  for (const value of values) {
    const old = byId.get(value.id);
    if (old && JSON.stringify(old) !== JSON.stringify(value))
      throw new Error(
        `BUCK5 returned conflicting ${value.type} ID ${value.id}.`,
      );
    byId.set(value.id, value);
  }
  return [...byId.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}
export function normalizeEdits(
  data: unknown,
  warn: (message: string) => void = console.warn,
): PublisherEdit[] {
  if (!Array.isArray(data))
    throw new Error('BUCK5 returned an invalid Edit hierarchy.');
  const edits: PublisherEdit[] = [];
  for (const raw of data) {
    const row = record(raw);
    const edit = entity(row.editKey, row.editName, 'Edit');
    if (row.editGroup != null && !Array.isArray(row.editGroup))
      throw new Error('BUCK5 returned an invalid Edit Group list.');
    const groups = unique(
      (row.editGroup ?? []).map((raw: unknown) => {
        const group = record(raw);
        return entity(group.editGroupKey, group.editGroupName, 'Group');
      }),
    );
    if (groups.length !== 1) {
      warn(
        `[BUCK5 Publisher] Edit ${edit.id} excluded: expected one Group, received ${groups.length}.`,
      );
      continue;
    }
    if (row.tasks != null && !Array.isArray(row.tasks))
      throw new Error('BUCK5 returned an invalid Task list.');
    const tasks = unique(
      (row.tasks ?? []).map((raw: unknown) => {
        const task = record(raw);
        return entity(task.taskKey, task.taskName, 'Task');
      }),
    );
    edits.push({ ...edit, type: 'Edit', editGroup: groups[0], tasks });
  }
  return unique(edits);
}

export const contextApi = {
  /**
   * Whether BUCK5 resolves `path` against a template, the same check Desktop's
   * Publisher makes on HostContext `full_path`. A miss is HTTP 200 with only
   * `{ message }`, so success means an `output` object came back.
   */
  async templateResolves(client: Client, path: string): Promise<boolean> {
    try {
      const { data } = await postTemplatesResolve({
        client,
        body: { inputPath: path },
      });
      const output = (data as { output?: unknown } | undefined)?.output;
      return !!output && typeof output === 'object' && !Array.isArray(output);
    } catch {
      return false;
    }
  },
  async versions(client: Client, task: string): Promise<number[]> {
    const { data } = await postAdvancedTraverseByKey({
      client,
      path: { key: task },
      body: {
        query: "# -($Child, 1)> item.type == 'Version' VIEW item",
      },
    });
    if (!Array.isArray(data))
      throw new Error('Could not check existing Aquarium versions.');
    return data.map((item) => {
      const name = (item as { data?: { name?: unknown } }).data?.name;
      if (typeof name !== 'string' || !/^v?\d+$/i.test(name))
        throw new Error(
          'An existing Aquarium version has an unrecognized name; check the Task before publishing.',
        );
      const version = Number(name.replace(/^v/i, ''));
      if (!Number.isSafeInteger(version) || version < 1)
        throw new Error('Invalid Aquarium version.');
      return version;
    });
  },
  launchProject(context: LaunchContext | null): Entity {
    if (!context?.projectName || !context.projectId)
      throw new Error(
        'Launch Premiere from BUCK5 with BUCK_PROJECT and BUCK_PROJECT_ID (or BUCK5_PROJECT_ID) to select a publishing production.',
      );
    return {
      id: context.projectId,
      name: context.projectName,
      type: 'Project',
    };
  },
  async edits(
    client: Client,
    project: string,
    warn?: (message: string) => void,
  ) {
    console.info(
      '[BUCK5 Publisher] Edit hierarchy request',
      JSON.stringify(
        {
          projectKey: project,
          endpoint: `/advanced/traverse/${encodeURIComponent(project)}`,
          body: EDIT_HIERARCHY_QUERY,
        },
        null,
        2,
      ),
    );
    const { data } = await postAdvancedTraverseByKey({
      client,
      path: { key: project },
      body: EDIT_HIERARCHY_QUERY,
    });
    console.info(
      '[BUCK5 Publisher] Edit hierarchy response',
      JSON.stringify({
        projectKey: project,
        responseType: Array.isArray(data) ? 'array' : typeof data,
        rawEditCount: Array.isArray(data) ? data.length : null,
        responseFields:
          data && typeof data === 'object' && !Array.isArray(data)
            ? Object.keys(data)
            : undefined,
      }),
    );
    const edits = normalizeEdits(data, warn);
    console.info(
      '[BUCK5 Publisher] Available Edits',
      JSON.stringify(
        {
          projectKey: project,
          editCount: edits.length,
          excludedEditCount: Array.isArray(data)
            ? data.length - edits.length
            : null,
          // Enough to identify the production/hierarchy without dumping the response.
          sample: edits.slice(0, 10).map((edit) => ({
            key: edit.id,
            name: edit.name,
            group: edit.editGroup,
            taskCount: edit.tasks.length,
          })),
        },
        null,
        2,
      ),
    );
    return edits;
  },
  // Remote writes use a fresh bulk hierarchy. UI validation uses the cached
  // hierarchy through resolveMappingContext and performs no network request.
  async validate(client: Client, context: EditContext) {
    return resolveMappingContext(
      context.project,
      await this.edits(client, context.project.id),
      {
        creativeId: context.editGroup?.id ?? null,
        editId: context.edit.id,
        taskId: context.task.id,
      },
    );
  },
};
