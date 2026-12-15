import { projectPath } from '../workfiles/types';
import {
  createSequenceMetadata,
  type MetadataAPI,
  type MetadataProject,
  type MetadataSequence,
  type XMPConstructor,
} from './metadata';
import { validateHostPlan } from './model';
import type { HostExportPlan, PublisherHost, SequenceInfo } from './types';

interface NativeSequence extends MetadataSequence {
  getProjectItem(): Promise<{ getId(): string }>;
  guid: { toString(): string };
  name: string;
  getEndTime(): Promise<{ ticks: string }>;
  getInPoint(): Promise<{ ticks: string }>;
  getOutPoint(): Promise<{ ticks: string }>;
  getTimebase(): Promise<string>;
  getFrameSize(): Promise<{ width: number; height: number }>;
}
interface NativeProject extends MetadataProject {
  guid: { toString(): string };
  name: string;
  path: string;
  getSequences(): Promise<NativeSequence[]>;
  getActiveSequence(): Promise<NativeSequence | null>;
}
declare function require(name: 'uxp'): { xmp: { XMPMeta: XMPConstructor } };
declare function require(name: 'premierepro'): Omit<
  MetadataAPI,
  'Project' | 'Constants'
> & {
  Project: { getActiveProject(): Promise<NativeProject | null> };
  ProjectUtils: {
    getSelection(
      project: NativeProject,
    ): Promise<{ getItems(): Promise<{ getId(): string }[]> }>;
  };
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
  Constants: MetadataAPI['Constants'] & {
    ExportType: { IMMEDIATELY: unknown };
  };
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
const sequenceMetadata = createSequenceMetadata(() => ({
  api: require('premierepro'),
  XMPMeta: require('uxp').xmp.XMPMeta,
}));
export const publisherHost: PublisherHost = {
  ...sequenceMetadata,
  async inspect(options) {
    const p = await require('premierepro').Project.getActiveProject();
    if (!p) return null;
    let sequences = await p.getSequences();
    const active = await p.getActiveSequence();
    if (options?.selectedOnly) {
      const selection =
        await require('premierepro').ProjectUtils.getSelection(p);
      const selected = new Set(
        (await selection.getItems()).map((item) => item.getId()),
      );
      const matches = await Promise.all(
        sequences.map(async (sequence) => ({
          sequence,
          selected: selected.has((await sequence.getProjectItem()).getId()),
        })),
      );
      sequences = matches
        .filter((item) => item.selected)
        .map((item) => item.sequence);
    }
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
