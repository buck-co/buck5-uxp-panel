import type { RenderEventAPI } from './render-events';

type Encoder = {
  launchEncoder?(): Promise<boolean>;
  startBatchEncode?(): Promise<boolean>;
};
type QueueAPI = Pick<RenderEventAPI, 'EventManager'> & {
  EncoderManager: { EVENT_RENDER_QUEUE?: string; getManager(): Encoder };
};
const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Subscribe before exportSequence. Queue notifications carry a job ID,
 * not a verified output path, so they are only a readiness hint. */
export async function prepareEncoder(
  api: QueueAPI,
  count: number,
  closed: () => boolean,
  sleep = delay,
) {
  const manager = api.EncoderManager.getManager();
  const event = api.EncoderManager.EVENT_RENDER_QUEUE;
  const jobs = new Set<string>();
  const receive = (value?: object) => {
    const id = (value as { jobID?: unknown } | undefined)?.jobID;
    if (typeof id === 'string' && id) jobs.add(id);
  };
  let listening = false;
  if (manager.launchEncoder) {
    try {
      const launched = await manager.launchEncoder();
      console.info('[BUCK5 Publisher] launchEncoder', launched);
    } catch (error) {
      // AME may already be running. Let exportSequence confirm acceptance.
      console.warn('[BUCK5 Publisher] launchEncoder', error);
    }
  }
  if (closed()) throw new Error('Publisher closed.');
  if (event && manager.startBatchEncode) {
    try {
      api.EventManager.addEventListener(manager, event, receive, false);
      listening = true;
    } catch (error) {
      console.warn(
        '[BUCK5 Publisher] AME queue notifications unavailable',
        error,
      );
    }
  }
  return {
    async wait() {
      if (!manager.startBatchEncode) return;
      // Some builds omit queue events. Give a cold encoder a bounded startup window.
      for (let tick = 0; tick < 32 && jobs.size < count; tick++) {
        if (closed()) throw new Error('Publisher closed.');
        await sleep(250);
      }
      console.info(
        '[BUCK5 Publisher] AME queue notifications',
        jobs.size,
        'expected',
        count,
      );
      if (closed()) throw new Error('Publisher closed.');
      await sleep(250);
    },
    dispose() {
      if (!listening || !event) return;
      listening = false;
      try {
        api.EventManager.removeEventListener(manager, event, receive);
      } catch (error) {
        console.warn('[BUCK5 Publisher] AME queue listener cleanup', error);
      }
    },
  };
}

export async function startEncoder(
  manager: Encoder,
  closed: () => boolean,
  sleep = delay,
) {
  if (!manager.startBatchEncode)
    throw new Error('Starting the AME queue requires Premiere 26.3 or newer.');
  // Retry an explicit refusal during startup, never a successful or ambiguous call.
  for (const pause of [0, 1000, 2500]) {
    if (pause) await sleep(pause);
    if (closed()) throw new Error('Publisher closed.');
    const accepted = await manager.startBatchEncode();
    console.info('[BUCK5 Publisher] startBatchEncode', accepted);
    if (accepted !== false) return accepted === true;
  }
  return false;
}
