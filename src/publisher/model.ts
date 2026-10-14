import { samePath } from '../paths';
import type {
  ExportPlan,
  HostExportPlan,
  SequenceInfo,
  SourceProject,
} from './types';

const TICKS_PER_SECOND = 254016000000;
function ticks(value: string) {
  if (!/^\d+$/.test(value))
    throw new Error('Sequence timing is unavailable. Refresh sequences.');
  return BigInt(value);
}
export function rangeInfo(sequence: SequenceInfo, range: ExportPlan['range']) {
  const end = ticks(sequence.endTicks),
    start = range === 'full' ? 0n : ticks(sequence.inTicks),
    stop = range === 'full' ? end : ticks(sequence.outTicks);
  if (end <= 0n || stop <= start || start < 0n || stop > end)
    throw new Error(
      'The export range must be nonempty and inside the sequence. Check its In/Out points.',
    );
  const timebase = ticks(sequence.timebase);
  if (timebase <= 0n) throw new Error('Invalid sequence timebase.');
  return {
    startTicks: String(start),
    endTicks: String(stop),
    seconds: Number(stop - start) / TICKS_PER_SECOND,
    frames: Number((stop - start) / timebase),
    fps: TICKS_PER_SECOND / Number(timebase),
  };
}
export function validateHostPlan(
  plan: HostExportPlan,
  current: SourceProject | null,
) {
  if (
    !current ||
    current.id !== plan.project.id ||
    (current.path !== plan.project.path &&
      !samePath(current.path, plan.project.path))
  )
    throw new Error('The active Premiere project changed. Refresh Publisher.');
  const sequence = current.sequences.find(
    (item) => item.id === plan.sequence.id,
  );
  if (!sequence)
    throw new Error(
      'The selected sequence no longer exists. Refresh Publisher.',
    );
  for (const key of [
    'endTicks',
    'inTicks',
    'outTicks',
    'timebase',
    'width',
    'height',
  ] as const)
    if (sequence[key] !== plan.sequence[key])
      throw new Error('Sequence settings or range changed. Refresh Publisher.');
  if (!plan.project.path)
    throw new Error('Save the project as a BUCK workfile first.');
  if (!/\.epr$/i.test(plan.presetPath))
    throw new Error('Choose an Adobe .epr export preset.');
  if (!plan.outputFolder) throw new Error('Choose a test export folder.');
  rangeInfo(sequence, plan.range);
  return sequence;
}
export function validatePlan(plan: ExportPlan, current: SourceProject | null) {
  const sequence = validateHostPlan(plan, current);
  for (const key of ['project', 'editGroup', 'edit', 'task'] as const)
    if (!plan.context[key]?.id)
      throw new Error('Choose a complete BUCK Edit/task context.');
  return sequence;
}
export function exportFilename(
  plan: HostExportPlan,
  extension: string,
  nonce: string,
) {
  const ext = extension.replace(/^\./, '');
  if (!/^[a-zA-Z0-9]+$/.test(ext))
    throw new Error('The preset did not provide a valid output extension.');
  const label =
    plan.sequence.name.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 70) ||
    'sequence';
  return `${label}_test_${nonce}.${ext}`;
}
