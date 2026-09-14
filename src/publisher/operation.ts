let running = false;
export async function publisherOperation<T>(action: () => Promise<T>) {
  if (running) throw new Error('A Publisher operation is already running.');
  running = true;
  try {
    return await action();
  } finally {
    running = false;
  }
}
