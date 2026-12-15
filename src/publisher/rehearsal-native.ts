import { workfileHost } from '../workfiles/premiere';
import {
  type DependencyClip,
  type DependencySequence,
  scanSequenceDependencies,
} from './dependencies';
import { prepareEncoder, startEncoder } from './encoder-queue';
import { boundSequence, publisherHost } from './premiere';
import type { PublishHost } from './publisher';
import { createRenderMonitor, type RenderEventAPI } from './render-events';

declare const require: (name: 'premierepro') => Omit<
  RenderEventAPI,
  'EncoderManager'
> & {
  ClipProjectItem: { cast(item: unknown): DependencyClip | null };
  ProjectConverter?: {
    exportAsOpenTimelineIO?: (
      sequence: unknown,
      path: string,
      suppressUI: boolean,
    ) => Promise<boolean>;
  };
  EncoderManager: {
    EVENT_RENDER_COMPLETE: string;
    EVENT_RENDER_QUEUE?: string;
    getManager(): {
      isAMEInstalled: boolean;
      launchEncoder?(): Promise<boolean>;
      startBatchEncode?(): Promise<boolean>;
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
const renderMonitor = createRenderMonitor(() => require('premierepro'));
export const rehearsalHost: PublishHost = {
  onRenderComplete: renderMonitor.subscribe,
  ...publisherHost,
  prepareQueue(count, closed) {
    return prepareEncoder(require('premierepro'), count, closed);
  },
  startQueue(closed) {
    return startEncoder(
      require('premierepro').EncoderManager.getManager(),
      closed,
    );
  },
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
    const sequence = await boundSequence(plan);
    return renderMonitor.queue(plan, path, () =>
      manager.exportSequence(
        sequence,
        api.Constants.ExportType.QUEUE_TO_AME,
        path,
        plan.presetPath,
        plan.range === 'full',
      ),
    );
  },
};

export { reviewEncoder } from './review';
