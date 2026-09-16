import type { EditContext } from './types';

export interface SavedAssignment {
  schema: 1;
  projectId: string;
  editId: string;
  taskId: string;
  template: 'ppro_edit_render';
}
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
export function savedAssignment(context: EditContext): SavedAssignment {
  return {
    schema: 1,
    projectId: context.project.id,
    editId: context.edit.id,
    taskId: context.task.id,
    template: 'ppro_edit_render',
  };
}
export function parseAssignment(value: string): SavedAssignment {
  const parsed = JSON.parse(value);
  if (
    parsed?.schema !== 1 ||
    parsed.template !== 'ppro_edit_render' ||
    ['projectId', 'editId', 'taskId'].some(
      (key) => typeof parsed[key] !== 'string' || !parsed[key],
    )
  )
    throw new Error(
      'Saved assignment has an unsupported or incomplete format.',
    );
  return parsed;
}
