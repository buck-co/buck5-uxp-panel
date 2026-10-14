import type { EditContext, Entity, PublisherEdit } from './types';

export interface SequenceAssignment {
  sequenceId: string;
  editId: string;
  taskId: string;
  version: string;
}
export function versionFromName(name: string): number | undefined {
  const match = name.match(/(?:^|[ _-])v(\d+)$/i);
  const value = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
export function nameWithVersion(name: string, version: number) {
  if (!Number.isSafeInteger(version) || version < 1)
    throw new Error('Choose a positive version.');
  const suffix = `v${String(version).padStart(3, '0')}`;
  return /(?:^|[ _-])v\d+$/i.test(name)
    ? name.replace(/v\d+$/i, suffix)
    : `${name}_${suffix}`;
}
export interface SequenceEditMapping {
  editId: string | null;
  taskId: string | null;
}
export function restoreSequenceMapping(
  edits: PublisherEdit[],
  stored: SequenceEditMapping,
): SequenceEditMapping {
  const edit = edits.find((item) => item.id === stored.editId);
  return {
    editId: edit?.id ?? null,
    taskId: edit?.tasks.find((item) => item.id === stored.taskId)?.id ?? null,
  };
}
export function changeEdit(editId: string | null): SequenceEditMapping {
  return { editId: editId || null, taskId: null };
}
export function resolveMappingContext(
  project: Entity,
  edits: PublisherEdit[],
  mapping: SequenceEditMapping,
): EditContext {
  const edit = edits.find((item) => item.id === mapping.editId);
  if (!edit)
    throw new Error(
      'Select an Edit belonging to this production. Refresh context.',
    );
  const task = edit.tasks.find((item) => item.id === mapping.taskId);
  if (!task) throw new Error('Select a Task belonging to this Edit.');
  if (!edit.editGroup?.id) throw new Error('The Edit has no valid Group.');
  return {
    project,
    edit: { id: edit.id, name: edit.name, type: edit.type },
    editGroup: edit.editGroup,
    task,
  };
}
