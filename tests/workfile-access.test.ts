import { describe, expect, test } from 'bun:test';
import { createWorkfileAccess, type Entry } from '../src/workfiles/access';

function folder(path: string) {
  const entries: Entry[] = [];
  const entry: Entry = {
    nativePath: path,
    isFile: false,
    getMetadata: async () => ({ size: 0 }),
    getEntries: async () => entries,
    createFolder: async (name) => {
      const child = folder(`${path}/${name}`);
      entries.push(child.entry);
      return child.entry;
    },
  };
  return {
    entry,
    entries,
    file: (name: string, size = 8) => {
      entries.push({
        nativePath: `${path}/${name}`,
        isFile: true,
        getMetadata: async () => ({ size }),
        getEntries: async () => {
          throw new Error('Not a folder');
        },
        createFolder: async () => {
          throw new Error('Not a folder');
        },
      });
    },
  };
}
describe('UXP project folder scope', () => {
  test('creates missing parents, detects collisions, and verifies nonempty output', async () => {
    const root = folder('/System/Volumes/Data/buck/work');
    const access = createWorkfileAccess(async () => root.entry);
    await access.prepare('/buck/work/nested/cut.prproj', false);
    expect(root.entries[0].nativePath).toBe(
      '/System/Volumes/Data/buck/work/nested',
    );
    root.file('cut.prproj');
    root.file('empty.prproj', 0);
    await expect(
      access.prepare('/buck/work/cut.prproj', false),
    ).rejects.toThrow('already exists');
    await access.prepare('/buck/work/cut.prproj', true);
    await access.readable('/buck/work/cut.prproj');
    await access.verify('/buck/work/cut.prproj');
    await expect(access.verify('/buck/work/empty.prproj')).rejects.toThrow(
      'nonempty',
    );
    await expect(access.readable('/buck/work/missing.prproj')).rejects.toThrow(
      'does not exist',
    );
    await expect(access.prepare('/buck/work/nested', true)).rejects.toThrow(
      '.prproj',
    );
  });
  test('explains the pipeline versus Finder mount mismatch before any write', async () => {
    const root = folder('/Volumes/work/current/POST_SANDBOX');
    const access = createWorkfileAccess(async () => root.entry);
    const destination =
      '/buck/work/current/POST_SANDBOX/Production/shots/test/ae/work/test.prproj';
    await expect(access.prepare(destination, false)).rejects.toThrow(
      `Destination: ${destination}`,
    );
    await expect(access.prepare(destination, false)).rejects.toThrow(
      'Allowed folder: /Volumes/work/current/POST_SANDBOX',
    );
    expect(root.entries).toHaveLength(0);
  });
  test('rejects sibling prefixes, traversal, missing grants and unavailable volumes', async () => {
    const root = folder('/work/project');
    const access = createWorkfileAccess(async () => root.entry);
    for (const path of [
      '/work/project-other/cut.prproj',
      '/work/project/../cut.prproj',
    ])
      await expect(access.prepare(path, false)).rejects.toThrow();
    expect(root.entries).toHaveLength(0);
    await expect(
      createWorkfileAccess(async () => undefined).prepare(
        '/work/cut.prproj',
        false,
      ),
    ).rejects.toThrow('Allow project folder');
    root.entry.getEntries = async () => {
      throw new Error('Volume unavailable');
    };
    await expect(
      access.prepare('/work/project/cut.prproj', false),
    ).rejects.toThrow('Volume unavailable');
  });
});
