/** Build-time development setting; regular builds have no artificial delay. */
export const publisherStepDelayMs = Number(
  import.meta.env?.VITE_PUBLISHER_STEP_DELAY_MS ?? 0,
);

export async function pausePublisherStep(
  closed: () => boolean,
  delayMs = publisherStepDelayMs,
) {
  const deadline = Date.now() + delayMs;
  while (Date.now() < deadline) {
    if (closed()) throw new Error('Publisher closed during development delay.');
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(50, deadline - Date.now())),
    );
  }
  if (closed()) throw new Error('Publisher closed during development delay.');
}
