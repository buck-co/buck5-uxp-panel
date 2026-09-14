import type { ExportFolder, PickedFile, PublisherFiles } from './types';

declare const require: (name: 'uxp') => {
  storage: {
    localFileSystem: {
      getFileForOpening(options: {
        types: string[];
        allowMultiple: boolean;
      }): Promise<PickedFile | null>;
      getFolder(): Promise<ExportFolder | null>;
    };
  };
};
export const publisherFiles: PublisherFiles = {
  async pickPreset() {
    const file = await require('uxp').storage.localFileSystem.getFileForOpening(
      { types: ['epr'], allowMultiple: false },
    );
    if (file && !/\.epr$/i.test(file.nativePath))
      throw new Error('Select an Adobe .epr preset.');
    return file;
  },
  async pickFolder() {
    return require('uxp').storage.localFileSystem.getFolder();
  },
};
