import { projectPath } from '../workfiles/types';
import { validateHostPlan } from './model';
import type { HostExportPlan, PublisherHost, SequenceInfo } from './types';

interface NativeSequence {
  guid: { toString(): string };
  name: string;
  getEndTime(): Promise<{ ticks: string }>;
  getInPoint(): Promise<{ ticks: string }>;
  getOutPoint(): Promise<{ ticks: string }>;
  getTimebase(): Promise<string>;
  getFrameSize(): Promise<{ width: number; height: number }>;
}
interface NativeProject {
  guid: { toString(): string };
  name: string;
  path: string;
  getSequences(): Promise<NativeSequence[]>;
  getActiveSequence(): Promise<NativeSequence | null>;
}
declare const require: (name: 'premierepro') => {
  Project: { getActiveProject(): Promise<NativeProject | null> };
  EncoderManager: {
    getExportFileExtension(
      sequence: NativeSequence,
      preset: string,
    ): Promise<string>;
    getManager(): {
      exportSequence(
        sequence: NativeSequence,
        type: unknown,
        output: string,
        preset: string,
        full: boolean,
      ): Promise<boolean>;
    };
  };
  Constants: { ExportType: { IMMEDIATELY: unknown } };
};
async function sequenceInfo(s: NativeSequence): Promise<SequenceInfo> {
  const [end, inside, outside, timebase, frame] = await Promise.all([
    s.getEndTime(),
    s.getInPoint(),
    s.getOutPoint(),
    s.getTimebase(),
    s.getFrameSize(),
  ]);
  return {
    id: s.guid.toString(),
    name: s.name,
    endTicks: end.ticks,
    inTicks: inside.ticks,
    outTicks: outside.ticks,
    timebase,
    width: frame.width,
    height: frame.height,
  };
}
export async function boundSequence(plan: HostExportPlan) {
  validateHostPlan(plan, await publisherHost.inspect());
  const project = await require('premierepro').Project.getActiveProject();
  if (
    !project ||
    project.guid.toString() !== plan.project.id ||
    projectPath(project.path) !== projectPath(plan.project.path)
  )
    throw new Error('Premiere project changed.');
  const sequence = (await project.getSequences()).find(
    (s) => s.guid.toString() === plan.sequence.id,
  );
  if (!sequence) throw new Error('Selected sequence is missing.');
  return sequence;
}
export const publisherHost: PublisherHost = {
  async inspect() {
    const p = await require('premierepro').Project.getActiveProject();
    if (!p) return null;
    const sequences = await p.getSequences(),
      active = await p.getActiveSequence();
    const result = {
      id: p.guid.toString(),
      name: p.name,
      path: p.path ? projectPath(p.path) : '',
      activeSequenceId: active?.guid.toString() ?? null,
      sequences: await Promise.all(sequences.map(sequenceInfo)),
    };
    const latest = await require('premierepro').Project.getActiveProject();
    if (!latest || latest.guid.toString() !== result.id)
      throw new Error(
        'Project changed during refresh. Refresh Publisher again.',
      );
    return result;
  },
  async extension(plan) {
    return require('premierepro').EncoderManager.getExportFileExtension(
      await boundSequence(plan),
      plan.presetPath,
    );
  },
  async export(plan, path) {
    const api = require('premierepro');
    return api.EncoderManager.getManager().exportSequence(
      await boundSequence(plan),
      api.Constants.ExportType.IMMEDIATELY,
      path,
      plan.presetPath,
      plan.range === 'full',
    );
  },
};
