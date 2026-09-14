import { workfileHost } from '../workfiles/premiere';
import {
  type DependencyClip,
  type DependencySequence,
  scanSequenceDependencies,
} from './dependencies';
import { boundSequence, publisherHost } from './premiere';
import type { RehearsalHost } from './rehearsal';

declare const require: (name: 'premierepro') => {
  ClipProjectItem: { cast(item: unknown): DependencyClip | null };
  ProjectConverter?: {
    exportAsOpenTimelineIO?: (
      sequence: unknown,
      path: string,
      suppressUI: boolean,
    ) => Promise<boolean>;
  };
  EncoderManager: {
    getManager(): {
      isAMEInstalled: boolean;
      exportSequence(
        sequence: unknown,
        type: unknown,
        output: string,
        preset: string,
        full: boolean,
      ): Promise<boolean>;
    };
  };
  Constants: { ExportType: { QUEUE_TO_AME: unknown } };
};
export const rehearsalHost: RehearsalHost = {
  ...publisherHost,
  async capabilities() {
    const api = require('premierepro');
    return {
      otio: typeof api.ProjectConverter?.exportAsOpenTimelineIO === 'function',
      ame: api.EncoderManager.getManager().isAMEInstalled === true,
    };
  },
  async dependencies(plan) {
    const sequence = await boundSequence(plan);
    const api = require('premierepro');
    return scanSequenceDependencies(
      sequence as unknown as DependencySequence,
      (item) => api.ClipProjectItem.cast(item),
    );
  },
  async save(plan) {
    await boundSequence(plan);
    await workfileHost.save(plan.project);
    await boundSequence(plan);
  },
  async otio(plan, path) {
    const api = require('premierepro');
    if (typeof api.ProjectConverter?.exportAsOpenTimelineIO !== 'function')
      throw new Error('Native OTIO export requires Premiere 26.2 or newer.');
    if (plan.range !== 'full')
      throw new Error('OTIO rehearsal requires Full sequence.');
    return api.ProjectConverter.exportAsOpenTimelineIO(
      await boundSequence(plan),
      path,
      true,
    );
  },
  async queue(plan, path) {
    const api = require('premierepro');
    const manager = api.EncoderManager.getManager();
    if (!manager.isAMEInstalled)
      throw new Error('Adobe Media Encoder is not installed.');
    return manager.exportSequence(
      await boundSequence(plan),
      api.Constants.ExportType.QUEUE_TO_AME,
      path,
      plan.presetPath,
      true,
    );
  },
};
