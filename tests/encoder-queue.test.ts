import { expect, test } from 'bun:test';
import { prepareEncoder, startEncoder } from '../src/publisher/encoder-queue';

function fixture() {
  let listener: ((event?: object) => void) | undefined;
  const calls: string[] = [];
  const manager = {
    launchEncoder: async () => {
      calls.push('launch');
      return true;
    },
    startBatchEncode: async () => {
      calls.push('start');
      return true;
    },
  };
  const api = {
    EncoderManager: { EVENT_RENDER_QUEUE: 'queued', getManager: () => manager },
    EventManager: {
      addEventListener(
        _target: unknown,
        name: string,
        handler: (event?: object) => void,
      ) {
        calls.push('listen:' + name);
        listener = handler;
      },
      removeEventListener(
        _target: unknown,
        _name: string,
        handler: (event?: object) => void,
      ) {
        if (handler === listener) listener = undefined;
        calls.push('dispose');
      },
    },
  };
  return {
    api,
    calls,
    manager,
    emit: (jobID: string) => listener?.({ jobID }),
  };
}

test('cold launch waits for distinct queued jobs before starting', async () => {
  const f = fixture();
  const gate = await prepareEncoder(
    f.api,
    2,
    () => false,
    async () => {
      f.calls.push('tick');
      f.emit('B');
    },
  );
  f.emit('A');
  f.emit('A');
  await gate.wait();
  await startEncoder(f.manager, () => false);
  gate.dispose();
  expect(f.calls).toEqual([
    'launch',
    'listen:queued',
    'tick',
    'tick',
    'start',
    'dispose',
  ]);
});

test('missing notifications have a bounded fallback and closing prevents a start', async () => {
  const f = fixture();
  let ms = 0;
  let closed = false;
  const gate = await prepareEncoder(
    f.api,
    1,
    () => closed,
    async (pause) => {
      ms += pause;
    },
  );
  await gate.wait();
  expect(ms).toBeGreaterThan(0);
  expect(ms).toBeLessThan(10000);
  closed = true;
  await expect(gate.wait()).rejects.toThrow('closed');
  await expect(startEncoder(f.manager, () => closed)).rejects.toThrow('closed');
  gate.dispose();
  expect(f.calls).not.toContain('start');
});

test('start retries explicit refusals only and stops on acceptance', async () => {
  const delays: number[] = [];
  let attempts = 0;
  const start = () =>
    startEncoder(
      { startBatchEncode: async () => ++attempts === 2 },
      () => false,
      async (ms) => {
        delays.push(ms);
      },
    );
  expect(await start()).toBe(true);
  expect(delays).toEqual([1000]);
  expect(await start()).toBe(false);
  expect(attempts).toBe(5);
  await expect(
    startEncoder(
      {
        startBatchEncode: async () => {
          attempts++;
          throw new Error('unknown');
        },
      },
      () => false,
    ),
  ).rejects.toThrow('unknown');
  expect(attempts).toBe(6);
  await expect(startEncoder({}, () => false)).rejects.toThrow('26.3');
});
