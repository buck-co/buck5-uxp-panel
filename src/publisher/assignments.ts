import type { EditContext, Entity, PublisherEdit } from './types';

export interface SequenceAssignment {
  sequenceId: string;
  creativeId: string;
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
  /** Creative: the Aquarium Group under Edits that holds the Edit. */
  creativeId: string | null;
  editId: string | null;
  taskId: string | null;
}
/** Creatives that hold at least one Edit, in Editorial order. */
export function creativesOf(edits: PublisherEdit[]): Entity[] {
  const creatives = new Map<string, Entity>();
  for (const edit of edits)
    if (edit.editGroup?.id && !creatives.has(edit.editGroup.id))
      creatives.set(edit.editGroup.id, edit.editGroup);
  return [...creatives.values()];
}
/**
 * Keep only selections that still exist. The Edit must belong to the Creative;
 * a missing Creative (mappings saved before Creatives existed)
 * is taken from the Edit's Group.
 */
export function restoreSequenceMapping(
  edits: PublisherEdit[],
  stored: SequenceEditMapping,
): SequenceEditMapping {
  const creativeId =
    creativesOf(edits).find((item) => item.id === stored.creativeId)?.id ??
    null;
  if (stored.creativeId && !creativeId)
    return { creativeId: null, editId: null, taskId: null };
  const edit = edits.find(
    (item) =>
      item.id === stored.editId &&
      (!creativeId || item.editGroup?.id === creativeId),
  );
  return {
    creativeId: creativeId ?? edit?.editGroup?.id ?? null,
    editId: edit?.id ?? null,
    taskId: edit?.tasks.find((item) => item.id === stored.taskId)?.id ?? null,
  };
}
export function changeCreative(creativeId: string | null): SequenceEditMapping {
  return { creativeId: creativeId || null, editId: null, taskId: null };
}
export function changeEdit(
  creativeId: string | null,
  editId: string | null,
): SequenceEditMapping {
  return {
    creativeId: creativeId || null,
    editId: editId || null,
    taskId: null,
  };
}
export function resolveMappingContext(
  project: Entity,
  edits: PublisherEdit[],
  mapping: SequenceEditMapping,
): EditContext {
  if (!mapping.creativeId) throw new Error('Select a Creative.');
  const edit = edits.find((item) => item.id === mapping.editId);
  if (!edit)
    throw new Error(
      'Select an Edit belonging to this production. Refresh context.',
    );
  if (edit.editGroup?.id !== mapping.creativeId)
    throw new Error('Select an Edit belonging to this Creative.');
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
