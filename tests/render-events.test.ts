import { expect, test } from 'bun:test';
import {
  createRenderMonitor,
  type RenderCompletion,
} from '../src/publisher/render-events';
import type { HostExportPlan } from '../src/publisher/types';

const plan = {
  project: { id: 'p' },
  sequence: { id: 's', name: 'Cut' },
} as HostExportPlan;
function fixture() {
  let handler: ((event?: object) => void) | undefined;
  let added = 0,
    removed = 0;
  const manager = {};
  const monitor = createRenderMonitor(() => ({
    EncoderManager: {
      EVENT_RENDER_COMPLETE: 'complete',
      getManager: () => manager,
    },
    EventManager: {
      addEventListener(target, name, fn, capture) {
        expect(target).toBe(manager);
        expect(name).toBe('complete');
        expect(capture).toBe(false);
        handler = fn;
        added++;
      },
      removeEventListener(target, name, fn) {
        expect(target).toBe(manager);
        expect(name).toBe('complete');
        expect(fn === handler).toBe(true);
        handler = undefined;
        removed++;
      },
    },
  }));
  const results: RenderCompletion[] = [];
  const stop = monitor.subscribe((event) => results.push(event));
  return {
    monitor,
    results,
    stop,
    emit: (event: object) => handler?.(event),
    counts: () => ({ added, removed }),
  };
}
test('AME completion matches canonical output paths, handles multiple files, and ignores unrelated or duplicate events', async () => {
  const f = fixture();
  await f.monitor.queue(plan, '/buck/cut.mov', async () => true);
  await f.monitor.queue(plan, '/buck/cut.mp4', async () => true);
  expect(f.results).toEqual([]);
  f.emit({
    jobID: 'job-1',
    outputFiles: [
      '/other.mov',
      null,
      'relative',
      '/System/Volumes/Data/buck/cut.mov',
    ],
  });
  expect(f.results).toEqual([
    {
      projectId: 'p',
      sequenceId: 's',
      sequenceName: 'Cut',
      outputPath: '/buck/cut.mov',
      jobId: 'job-1',
    },
  ]);
  f.emit({ jobID: 'job-2', outputFiles: ['/buck/cut.mov', '/buck/cut.mp4'] });
  expect(f.results).toHaveLength(2);
  f.emit({ outputFiles: 'invalid' });
  expect(f.results).toHaveLength(2);
  f.stop();
  expect(f.counts()).toEqual({ added: 1, removed: 1 });
});
test('completion during submission is captured; rejected submissions and closed panels do not retain pending outputs', async () => {
  const f = fixture();
  await f.monitor.queue(plan, '/fast.mov', async () => {
    f.emit({ jobID: 'fast', outputFiles: ['/fast.mov'] });
    return true;
  });
  expect(f.results).toHaveLength(1);
  await f.monitor.queue(plan, '/rejected.mov', async () => false);
  await expect(
    f.monitor.queue(plan, '/failed.mov', async () => {
      throw new Error('Rejected');
    }),
  ).rejects.toThrow('Rejected');
  f.emit({ outputFiles: ['/rejected.mov', '/failed.mov'] });
  expect(f.results).toHaveLength(1);
  await f.monitor.queue(plan, '/closed.mov', async () => true);
  f.stop();
  const reopened: RenderCompletion[] = [];
  const stop = f.monitor.subscribe((event) => reopened.push(event));
  f.emit({ outputFiles: ['/closed.mov'] });
  expect(reopened).toEqual([]);
  stop();
});
