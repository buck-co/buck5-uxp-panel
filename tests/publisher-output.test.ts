import { expect, test } from 'bun:test';
import { accessEditorialFolder } from '../src/publisher/files';
import { resolveRenderOutput } from '../src/publisher/output';
import type {
  EditContext,
  ExportFolder,
  PublisherFiles,
} from '../src/publisher/types';

const context: EditContext = {
  project: { id: 'p', name: 'Project', type: 'Project' },
  editGroup: { id: 'g', name: 'Campaign', type: 'Group' },
  edit: { id: 'e', name: 'Main', type: 'Edit' },
  task: { id: 't', name: 'Edit', type: 'Task' },
};
const projectRoot = '/buck/work/current/Project';
const root = `${projectRoot}/Production/edits/render/Campaign/Main/Edit/ppro`;

test('native lookup distinguishes missing children from unavailable mounts without creating folders', async () => {
  let created = 0;
  const folders = new Map<string, ExportFolder>();
  function folder(path: string): ExportFolder {
    const value: ExportFolder = {
      nativePath: path,
      getEntries: async () =>
        [...folders.keys()]
          .filter((key) => key.slice(0, key.lastIndexOf('/')) === path)
          .map((key) => ({
            name: key.slice(key.lastIndexOf('/') + 1),
            nativePath: key,
            isFile: false,
            getMetadata: async () => ({ size: 0 }),
          })),
      createFolder: async (name) => {
        created++;
        return folder(`${path}/${name}`);
      },
    };
    folders.set(path, value);
    return value;
  }
  folder(projectRoot);
  const fs = {
    getEntryWithUrl: async (url: string) => {
      const value = folders.get(
        decodeURIComponent(url.replace(/^file:\/\//, '')),
      );
      if (!value) throw new Error('Mount unavailable');
      return value;
    },
  };
  expect(await accessEditorialFolder(root, false, fs)).toBeNull();
  expect(created).toBe(0);
  expect((await accessEditorialFolder(root, true, fs))?.nativePath).toBe(root);
  expect(created).toBe(7);
  expect((await accessEditorialFolder(root, false, fs))?.nativePath).toBe(root);
  expect(created).toBe(7);
  folders.delete(projectRoot);
  await expect(accessEditorialFolder(root, false, fs)).rejects.toThrow(
    'Mount unavailable',
  );
  expect(created).toBe(7);
});

test('destination inspection of a missing render root creates nothing and includes Aquarium versions', async () => {
  const lookedUp: string[] = [],
    created: string[] = [];
  const files: PublisherFiles = {
    projectFolder: async () => ({
      nativePath: projectRoot,
      getEntries: async () => [],
    }),
    pickPreset: async () => null,
    listPresets: async () => [],
    pickFolder: async () => null,
    findFolder: async (path) => {
      lookedUp.push(path);
      return null;
    },
    resolveFolder: async (path) => {
      created.push(path);
      return { nativePath: path, getEntries: async () => [] };
    },
  };
  const output = await resolveRenderOutput(
    files,
    context,
    'mov',
    undefined,
    [2, 12],
    false,
  );
  expect(output.version).toBe(13);
  expect(output.folder).toBeNull();
  expect(lookedUp).toEqual([root]);
  expect(created).toEqual([]);
  await expect(
    resolveRenderOutput(files, context, 'mov', 12, [12], false),
  ).rejects.toThrow('already exists');
  const materialized = await resolveRenderOutput(
    files,
    context,
    'mov',
    13,
    [12],
  );
  expect(materialized.folder?.nativePath).toBe(
    `${root}/Campaign_Main_Edit_v013`,
  );
  expect(created).toEqual([`${root}/Campaign_Main_Edit_v013`]);
  files.findFolder = async () => {
    throw new Error('Permission denied');
  };
  await expect(
    resolveRenderOutput(files, context, 'mov', undefined, [], false),
  ).rejects.toThrow('Permission denied');
});
