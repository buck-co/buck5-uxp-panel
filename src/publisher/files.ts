import { buckProjectFolder, buckSharedPresetFolder } from '../paths';
import type { ExportFolder, PickedFile, PublisherFiles } from './types';

declare const require: (name: 'uxp') => {
  os?: { platform?: () => 'darwin' | 'win32' | 'linux' };
  storage: {
    localFileSystem: {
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
    const normalized = path.replace(/\\/g, '/');
    const toUrl = (value: string) =>
      value.startsWith('//')
        ? `file:${value}`
        : `file://${value.startsWith('/') ? '' : '/'}${value
            .split('/')
            .map((part: string) => encodeURIComponent(part))
            .join('/')}`;
    const storage = require('uxp').storage.localFileSystem;
    try {
      return await storage.getEntryWithUrl(toUrl(normalized));
    } catch {
      const separator = normalized.lastIndexOf('/');
      if (separator <= 0)
        throw new Error(`Output folder is unavailable: ${path}`);
      const parent = await this.resolveFolder(normalized.slice(0, separator));
      if (!parent.createFolder)
        throw new Error(`Output folder is unavailable: ${path}`);
      return parent.createFolder(normalized.slice(separator + 1));
    }
  },
};
