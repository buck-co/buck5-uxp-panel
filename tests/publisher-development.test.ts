import { expect, test } from 'bun:test';
import { pausePublisherStep } from '../src/publisher/development';

test('development pacing waits before allowing a step to execute', async () => {
  const start = Date.now();
  await pausePublisherStep(() => false, 60);
  expect(Date.now() - start).toBeGreaterThanOrEqual(60);
});

test('closing the Publisher during the delay prevents subsequent execution', async () => {
  let closed = false;
  const pending = pausePublisherStep(() => closed, 200);
  closed = true;
  await expect(pending).rejects.toThrow('Publisher closed');
});
