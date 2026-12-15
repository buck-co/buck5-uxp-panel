import {
  buckProjectFolder,
  buckSharedPresetFolder,
  canonicalPath,
} from '../paths';
import type {
  DataFolder,
  ExportFolder,
  PickedFile,
  PublisherFiles,
} from './types';

declare const require: (name: 'uxp') => {
  os?: { platform?: () => 'darwin' | 'win32' | 'linux' };
  shell?: { openPath(path: string): Promise<string> };
  storage: {
    formats: { binary: unknown };
    localFileSystem: {
      getPluginFolder?(): Promise<{
        getEntry(name: string): Promise<ExportFolder>;
      }>;
      getDataFolder(): Promise<DataFolder>;
      getFileForOpening(options: {
        types: string[];
        allowMultiple: boolean;
      }): Promise<PickedFile | null>;
      getFolder(): Promise<ExportFolder | null>;
      getEntryWithUrl(url: string): Promise<ExportFolder>;
    };
  };
};
export const publisherFiles: PublisherFiles = {
  async readMedia(path) {
    const parent = await accessEditorialFolder(
      path.slice(0, path.lastIndexOf('/')),
      false,
    );
    const file = (await parent?.getEntries())?.find(
      (entry) => entry.name === path.split('/').pop(),
    );
    if (!file?.read)
      throw new Error(`Unable to open review attachment: ${path}`);
    const size = (await file.getMetadata()).size;
    const data = await file.read({
      format: require('uxp').storage.formats.binary,
    });
    if (!(data instanceof ArrayBuffer) || data.byteLength !== size)
      throw new Error('Could not read complete attachment.');
    return data;
  },
  findFolder: (path) => accessEditorialFolder(path, false),
  dataFolder: () => require('uxp').storage.localFileSystem.getDataFolder(),
  async reveal(path) {
    const shell = require('uxp').shell;
    if (!shell?.openPath) throw new Error('Opening folders is unavailable.');
    // openPath resolves with an error message, or an empty string on success.
    const failure = await shell.openPath(path);
    if (failure) throw new Error(`Could not open ${path}: ${failure}`);
  },
  async projectFolder(project) {
    const uxp = require('uxp');
    const path = buckProjectFolder(project, uxp.os?.platform?.() ?? 'darwin');
    const normalized = path.replace(/\\/g, '/');
    const url = `file:${normalized.startsWith('//') ? '' : '//'}${normalized
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`;
    const folder = await uxp.storage.localFileSystem.getEntryWithUrl(url);
    await folder.getEntries();
    return folder;
  },
  async pickPreset() {
    const file = await require('uxp').storage.localFileSystem.getFileForOpening(
      { types: ['epr'], allowMultiple: false },
    );
    if (file && !/\.epr$/i.test(file.nativePath))
      throw new Error('Select an Adobe .epr preset.');
    return file;
  },
  async listPresets() {
    const fs = require('uxp').storage.localFileSystem;
    const platform = require('uxp').os?.platform?.() ?? 'darwin';
    if (fs.getPluginFolder) {
      const bundle = await fs.getPluginFolder();
      const presets = await bundle.getEntry('presets');
      return presets.getEntries();
    }
    const path = buckSharedPresetFolder(platform);
    const normalized = path.replace(/\\/g, '/');
    const url = normalized.startsWith('//')
      ? `file:${normalized}`
      : `file://${normalized.startsWith('/') ? '' : '/'}${normalized
          .split('/')
          .map((part: string) => encodeURIComponent(part))
          .join('/')}`;
    const folder = await fs.getEntryWithUrl(url);
    const entries = await folder.getEntries();
    return entries
      .filter(
        (entry: PickedFile) =>
          entry.isFile !== false &&
          !entry.name.startsWith('.') &&
          !entry.nativePath.split(/[\\/]/).pop()?.startsWith('.') &&
          /\.epr$/i.test(entry.nativePath),
      )
      .sort((left: PickedFile, right: PickedFile) =>
        left.name.localeCompare(right.name),
      );
  },
  async pickFolder() {
    return require('uxp').storage.localFileSystem.getFolder();
  },
  async resolveFolder(path: string) {
    const folder = await accessEditorialFolder(path, true);
    if (!folder) throw new Error(`Output folder is unavailable: ${path}`);
    return folder;
  },
};

export async function accessEditorialFolder(
  path: string,
  create: boolean,
  fs: { getEntryWithUrl(url: string): Promise<ExportFolder> } = require('uxp')
    .storage.localFileSystem,
): Promise<ExportFolder | null> {
  const normalized = canonicalPath(path);
  const boundary = normalized.indexOf('/Production/edits/');
  if (boundary < 0) throw new Error('Expected an Editorial render directory.');
  const url = (value: string) =>
    `file:${value.startsWith('//') ? '' : value.startsWith('/') ? '//' : '///'}${value.split('/').map(encodeURIComponent).join('/')}`;
  // Anchor on the mounted production root. A missing/offline production is
  // an error, not an empty version history. Enumerate before opening children
  // so only an observed absent child is treated as a missing directory.
  let current = normalized.slice(0, boundary);
  let folder = await fs.getEntryWithUrl(url(current));
  for (const segment of normalized.slice(boundary + 1).split('/')) {
    const child = (await folder.getEntries()).find(
      (entry) => entry.name === segment,
    );
    if (!child) {
      if (!create) return null;
      if (!folder.createFolder)
        throw new Error(`Cannot create output folder: ${current}/${segment}`);
      folder = await folder.createFolder(segment);
      current += `/${segment}`;
      continue;
    }
    if (child.isFile)
      throw new Error(`Expected a folder: ${current}/${segment}`);
    current += `/${segment}`;
    folder = await fs.getEntryWithUrl(url(current));
  }
  return folder;
}
