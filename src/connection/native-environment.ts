import { addonName } from './native-addon';

declare const require: (name: string) => unknown;

export async function readLaunchEnvironment(): Promise<unknown> {
  try {
    const loaded = (await require(addonName)) as {
      default?: unknown;
      module?: unknown;
      addon?: unknown;
      readLaunchEnvironment?: () => unknown;
    } | null;
    if (!loaded || typeof loaded !== 'object')
      throw new Error('The add-on returned a non-object module.');
    const candidates = [
      loaded,
      loaded.default,
      loaded.module,
      loaded.addon,
    ].filter(
      (value): value is { readLaunchEnvironment?: () => unknown } =>
        !!value && typeof value === 'object',
    );
    const addon = candidates.find(
      (value) => typeof value.readLaunchEnvironment === 'function',
    );
    if (!addon)
      throw new Error(
        `The add-on loaded without readLaunchEnvironment() (exports: ${Object.keys(loaded).join(', ') || 'none'}).`,
      );
    const read = addon.readLaunchEnvironment;
    if (!read)
      throw new Error('The add-on export disappeared before invocation.');
    return read();
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    console.error(`[BUCK5] native environment add-on: ${detail}`);
    throw new Error(
      `The BUCK5 native add-on could not read Premiere’s launch environment: ${detail}`,
    );
  }
}
