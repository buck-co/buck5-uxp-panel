import { addonName, reviewProtocol } from '../connection/native-addon';
import { type Master, masterFiles } from './masters';
import { rangeInfo } from './model';
import type { HostExportPlan } from './types';

type ReviewJob = (...args: string[]) => number;
export type ReviewProgress = { message: string; percent?: number };

// The native helper returns encoded frames or a negative stage code.
export function reviewProgress(
  value: number,
  frames: number,
  seconds: number,
): ReviewProgress {
  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  if (value === -1)
    return { message: `Checking ProRes video and audio · ${elapsed}` };
  if (value === -2) return { message: `Verifying MP4 · ${elapsed}` };
  if (value === -3)
    return { message: `Copying and verifying on server · ${elapsed}` };
  if (value === -4)
    return { message: `MP4 complete · ${elapsed}`, percent: 100 };
  if (value < 0 || !Number.isInteger(value) || frames <= 0)
    throw new Error('Invalid review encoder progress.');
  const percent = Math.min(99, Math.floor((value * 100) / frames));
  return {
    message: `FFmpeg ${percent}% · ${value}/${frames} frames · ${elapsed}`,
    percent,
  };
}
declare const require: (
  name: typeof addonName,
) => Promise<Record<string, unknown>>;

export function checkReviewModule(loaded: Record<string, unknown>) {
  const module = [loaded, loaded.default, loaded.module, loaded.addon].find(
    (value): value is { reviewJob: ReviewJob; reviewProtocol?: unknown } =>
      !!value &&
      typeof value === 'object' &&
      'reviewJob' in value &&
      typeof value.reviewJob === 'function',
  );
  if (!module)
    throw new Error(
      'Install the BUCK5 native review encoder before publishing.',
    );
  if (module.reviewProtocol !== reviewProtocol)
    throw new Error(
      'Premiere loaded an incompatible BUCK5 review encoder. Save your work, quit Premiere, relaunch through BUCK5 and load the updated panel before publishing.',
    );
  module.reviewJob('check');
  return module;
}

export async function reviewEncoder() {
  const module = checkReviewModule(await require(addonName));
  return async (
    plan: HostExportPlan,
    mov: string,
    closed: () => boolean,
    progress?: (event: ReviewProgress) => void,
  ) => {
    const master = (Object.keys(masterFiles) as Master[]).find((key) =>
      plan.presetPath.replace(/\\/g, '/').endsWith('/' + masterFiles[key]),
    );
    if (!master) throw new Error('Unrecognized ProRes master preset.');
    const { width, height } = plan.sequence;
    const id = Date.now() + '-' + Math.random().toString(36).slice(2);
    const frames = rangeInfo(plan.sequence, plan.range).frames;
    const start = Date.now();
    if (closed()) throw new Error('Publisher closed.');
    module.reviewJob(
      'start',
      id,
      mov,
      String(width),
      String(height),
      master,
      String(frames),
    );
    progress?.(reviewProgress(-1, frames, 0));
    let previous = '';
    let checkingMaster = true;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      const value = module.reviewJob(closed() ? 'cancel' : 'poll', id);
      if (!closed()) {
        if (checkingMaster && value !== -1) {
          checkingMaster = false;
          console.info(
            '[BUCK5 Publisher] ProRes metadata check (ms, sampled)',
            Date.now() - start,
          );
        }
        const event = reviewProgress(
          value,
          frames,
          Math.floor((Date.now() - start) / 1000),
        );
        if (previous !== event.message) progress?.(event);
        previous = event.message;
      }
      if (value === -4) return;
    }
  };
}
