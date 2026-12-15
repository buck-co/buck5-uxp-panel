import type { DataFolder } from './types';

/**
 * Recovery record for Aquarium writes: one key per created item, so a Desktop
 * Retry or a new Publisher session never registers the same render twice.
 * Keys are stable strings such as `publishfile:<task>:<path>`.
 */
export interface PublishJournal {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export function memoryJournal(
  entries = new Map<string, string>(),
): PublishJournal {
  return {
    get: async (key) => entries.get(key) ?? null,
    set: async (key, value) => {
      entries.set(key, value);
    },
  };
}

/** Persists in the plugin data folder (`publish-journal.json`). */
export function dataFolderJournal(
  folder: () => Promise<DataFolder>,
  name = 'publish-journal.json',
): PublishJournal {
  let cache: Promise<Record<string, string>> | undefined;
  let writes = Promise.resolve();
  async function load() {
    cache ??= (async () => {
      try {
        const value = JSON.parse(
          await (await (await folder()).getEntry(name)).read(),
        );
        return value && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, string>)
          : {};
      } catch {
        return {};
      }
    })();
    return cache;
  }
  return {
    async get(key) {
      return (await load())[key] ?? null;
    },
    async set(key, value) {
      const entries = await load();
      entries[key] = value;
      // Serialize writes: the last one always holds every entry.
      writes = writes.then(async () => {
        const file = await (await folder()).createFile(name, {
          overwrite: true,
        });
        await file.write(JSON.stringify(entries, null, 2));
      });
      await writes;
    },
  };
}
