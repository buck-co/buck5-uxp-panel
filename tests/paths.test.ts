import { describe, expect, test } from 'bun:test';
import {
  buckProjectFolder,
  canonicalPath,
  pathRelativeTo,
  samePath,
} from '../src/paths';
import { auditDependencies } from '../src/publisher/dependencies';
import { createWorkfileAccess, type Entry } from '../src/workfiles/access';
import { projectPath } from '../src/workfiles/types';

describe('BUCK namespace paths', () => {
  const logical = '/buck/work/current/POST_SANDBOX';
  const native = `/System/Volumes/Data${logical}`;
  test('both aliases have one identity in either direction, including the namespace root', () => {
    expect(canonicalPath('/System/Volumes/Data/buck')).toBe('/buck');
    expect(canonicalPath(`${native}//edits/cut.prproj`)).toBe(
      `${logical}/edits/cut.prproj`,
    );
    expect(samePath(`${native}/`, logical)).toBe(true);
    expect(samePath(logical, native)).toBe(true);
    expect(projectPath(`${native}/edits/cut.prproj`)).toBe(
      `${logical}/edits/cut.prproj`,
    );
    for (const root of [native, logical])
      for (const base of [native, logical])
        expect(pathRelativeTo(`${base}/media/clip.mov`, root)).toBe(
          'media/clip.mov',
        );
  });
  test('does not merge different namespaces, productions, case, or path substrings', () => {
    for (const path of [
      '/System/Volumes/Data/buck-other/x',
      '/Volumes/work/x',
      '/System/Volumes/Data/Users/name/x',
    ])
      expect(canonicalPath(path)).toBe(path);
    for (const path of [
      `${logical}-other/a.mov`,
      '/buck/work/current/OTHER/a.mov',
      '/Volumes/work/current/POST_SANDBOX/a.mov',
      `${logical.toLowerCase()}/a.mov`,
    ])
      expect(pathRelativeTo(path, native)).toBeNull();
    expect(canonicalPath('/archive/System/Volumes/Data/buck/a')).toBe(
      '/archive/System/Volumes/Data/buck/a',
    );
  });
  test('rejects traversal and invalid inputs before mapping; keeps Windows roots and UNC shares', () => {
    for (const value of [
      null,
      '',
      'System/Volumes/Data/buck/a',
      '/System/Volumes/Data/buck/../other/a',
      `${native}/./a`,
      `${native}/a\0b`,
      'file:///buck/a',
    ])
      expect(() => canonicalPath(value)).toThrow();
    expect(canonicalPath('C:\\work\\cut.prproj')).toBe('C:/work/cut.prproj');
    expect(pathRelativeTo('C:/work/cut.prproj', 'C:/')).toBe('work/cut.prproj');
    expect(canonicalPath('\\\\server\\share\\cut.prproj')).toBe(
      '//server/share/cut.prproj',
    );
  });
  test('builds the inherited BUCK project folder with platform separators', () => {
    expect(buckProjectFolder('POST_SANDBOX', 'darwin')).toBe(
      '/buck/work/current/POST_SANDBOX',
    );
    expect(buckProjectFolder('POST_SANDBOX', 'linux')).toBe(
      '/buck/work/current/POST_SANDBOX',
    );
    expect(buckProjectFolder('POST_SANDBOX', 'win32')).toBe(
      '\\\\buck\\work\\current\\POST_SANDBOX',
    );
    for (const value of [
      '',
      '.',
      '..',
      'POST/SANDBOX',
      'POST\\SANDBOX',
      ' POST',
    ])
      expect(() => buckProjectFolder(value)).toThrow();
  });
  test('Publisher accepts native/logical media roots but reports the genuinely outside clip', () => {
    const scan = {
      sequences: 1,
      issues: [],
      files: [
        {
          name: 'inside',
          path: `${native}/Production/shots/a.mov`,
          kind: 'media' as const,
          offline: false,
        },
        {
          name: 'outside',
          path: '/System/Volumes/Data/buck/work/current/BAMBOO/a.mov',
          kind: 'media' as const,
          offline: false,
        },
      ],
    };
    for (const root of [logical, native]) {
      const result = auditDependencies(scan, root);
      expect(result.canonicalRoot).toBe(logical);
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0]).toContain(
        'Mapped media: /buck/work/current/BAMBOO/a.mov',
      );
    }
  });
  test('Open/Save uses the existing UXP grant while comparing mapped paths in both directions', async () => {
    for (const [rootPath, requestPath] of [
      [native, logical],
      [logical, native],
    ]) {
      const entry = {
        nativePath: `${rootPath}/cut.prproj`,
        isFile: true,
        getMetadata: async () => ({ size: 9 }),
      } as Entry;
      const root = {
        nativePath: rootPath,
        isFile: false,
        getEntries: async () => [entry],
      } as Entry;
      const access = createWorkfileAccess(async () => root);
      await access.readable(`${requestPath}/cut.prproj`);
      await access.verify(`${requestPath}/cut.prproj`);
      await expect(
        access.prepare(`${requestPath}/cut.prproj`, false),
      ).rejects.toThrow('already exists');
      expect(root.nativePath).toBe(rootPath);
      expect(entry.nativePath).toBe(`${rootPath}/cut.prproj`);
    }
  });
});
