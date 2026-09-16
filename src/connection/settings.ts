import { readLaunchEnvironment } from '@launch-environment';
import { type Endpoints, validateEndpoints } from './endpoints';
import { resolveStartup } from './launch-context';

interface FileEntry {
  read(): Promise<string>;
  write(value: string): Promise<void>;
}
interface FolderEntry {
  getEntry(name: string): Promise<FileEntry>;
  createFile(name: string, options: { overwrite: boolean }): Promise<FileEntry>;
}
declare const require: (name: 'uxp') => {
  storage: {
    localFileSystem: {
      getDataFolder(): Promise<FolderEntry>;
      getFileForOpening(options: {
        types: string[];
      }): Promise<FileEntry | null>;
    };
  };
};

export const settings = {
  async startup() {
    return resolveStartup(readLaunchEnvironment, () => settings.load());
  },
  async load(): Promise<Endpoints | null> {
    const folder = await require('uxp').storage.localFileSystem.getDataFolder();
    let file: FileEntry;
    try {
      file = await folder.getEntry('connection.json');
    } catch {
      return null;
    }
    return validateEndpoints(JSON.parse(await file.read()));
  },
  async save(value: Endpoints) {
    const folder = await require('uxp').storage.localFileSystem.getDataFolder();
    const file = await folder.createFile('connection.json', {
      overwrite: true,
    });
    await file.write(JSON.stringify(validateEndpoints(value)));
  },
  async pick(): Promise<Endpoints | null> {
    const file = await require('uxp').storage.localFileSystem.getFileForOpening(
      { types: ['json'] },
    );
    return file ? validateEndpoints(JSON.parse(await file.read())) : null;
  },
};
