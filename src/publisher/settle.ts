export interface SettleOptions {
  /** Poll interval in ms. */
  intervalMs?: number;
  /** How long the size must stay unchanged without a completion event. */
  stableMs?: number;
  /** Give up after this long. */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export const defaultSettle: Required<Omit<SettleOptions, 'sleep' | 'now'>> = {
  intervalMs: 5_000,
  stableMs: 30_000,
  timeoutMs: 4 * 60 * 60_000,
};

/**
 * Waits until a render output is finished: nonempty and either reported
 * complete by Media Encoder or unchanged in size for `stableMs`.
 * `size` returns null while the file does not exist.
 */
export async function waitForRender(
  size: () => Promise<number | null>,
  completed: () => boolean,
  options: SettleOptions & {
    isClosed?: () => boolean;
    progress?: (message: string) => void;
    label?: string;
  } = {},
) {
  const intervalMs = options.intervalMs ?? defaultSettle.intervalMs;
  const stableMs = options.stableMs ?? defaultSettle.stableMs;
  const timeoutMs = options.timeoutMs ?? defaultSettle.timeoutMs;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const now = options.now ?? Date.now;
  const label = options.label ?? 'render';
  const start = now();
  let last: number | null = null;
  let since = start;
  let reported = 0;
  for (;;) {
    if (options.isClosed?.()) throw new Error('Publisher closed.');
    const current = await size();
    const time = now();
    if (current && current > 0) {
      if (completed()) return current;
      if (current !== last) {
        last = current;
        since = time;
      } else if (time - since >= stableMs) return current;
    } else {
      last = null;
      since = time;
    }
    if (time - start >= timeoutMs)
      throw new Error(
        current
          ? `${label} is still growing after ${Math.round(timeoutMs / 60_000)} min. Check Media Encoder, then Retry.`
          : `${label} was not written within ${Math.round(timeoutMs / 60_000)} min. Start the Media Encoder queue, then Retry.`,
      );
    // A progress line about once a minute while waiting.
    if (time - reported >= 60_000) {
      reported = time;
      options.progress?.(
        current
          ? `Waiting for ${label} to finish (${current} bytes so far).`
          : `Waiting for Media Encoder to write ${label}. Start the queue if it is paused.`,
      );
    }
    await sleep(intervalMs);
  }
}
