import { canonicalPath } from '../paths';
import type { HostExportPlan } from './types';

export interface RenderCompletion {
  projectId: string;
  sequenceId: string;
  sequenceName: string;
  outputPath: string;
  jobId: string;
}
export interface RenderEventAPI {
  EncoderManager: { EVENT_RENDER_COMPLETE: string; getManager(): unknown };
  EventManager: {
    addEventListener(
      target: unknown,
      name: string,
      handler: (event?: object) => void,
      capture: boolean,
    ): void;
    removeEventListener(
      target: unknown,
      name: string,
      handler: (event?: object) => void,
    ): void;
  };
}

/** Subscribe before submission: fast renders can complete before queue resolves. */
export function createRenderMonitor(runtime: () => RenderEventAPI) {
  const listeners = new Set<(result: RenderCompletion) => void>();
  const pending = new Map<string, Omit<RenderCompletion, 'jobId'>>();
  let detach: (() => void) | undefined;
  function receive(event?: object) {
    const data = event as
      | { jobID?: unknown; outputFiles?: unknown }
      | undefined;
    console.info('[BUCK5 Publisher] EVENT_RENDER_COMPLETE', event);
    if (!Array.isArray(data?.outputFiles)) return;
    for (const file of data.outputFiles) {
      let path: string;
      try {
        path = canonicalPath(file);
      } catch {
        continue;
      }
      const tracked = pending.get(path);
      if (!tracked) continue;
      pending.delete(path);
      const result = { ...tracked, jobId: String(data?.jobID ?? '') };
      for (const listener of listeners) listener(result);
    }
  }
  return {
    subscribe(listener: (result: RenderCompletion) => void) {
      if (!detach) {
        const api = runtime(),
          manager = api.EncoderManager.getManager();
        const event = api.EncoderManager.EVENT_RENDER_COMPLETE;
        if (!event) throw new Error('AME completion events are unavailable.');
        api.EventManager.addEventListener(manager, event, receive, false);
        detach = () =>
          api.EventManager.removeEventListener(manager, event, receive);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          detach?.();
          detach = undefined;
          pending.clear();
        }
      };
    },
    async queue(
      plan: HostExportPlan,
      path: string,
      submit: () => Promise<boolean>,
    ) {
      const key = canonicalPath(path);
      const item = {
        projectId: plan.project.id,
        sequenceId: plan.sequence.id,
        sequenceName: plan.sequence.name,
        outputPath: key,
      };
      if (listeners.size) pending.set(key, item);
      try {
        const accepted = await submit();
        if (!accepted && pending.get(key) === item) pending.delete(key);
        return accepted;
      } catch (error) {
        if (pending.get(key) === item) pending.delete(key);
        throw error;
      }
    },
  };
}
