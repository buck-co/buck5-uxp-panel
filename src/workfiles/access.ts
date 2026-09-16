import { canonicalPath, pathRelativeTo } from '../paths';
import { projectPath, type WorkfileAccess } from './types';
export interface Entry {
  nativePath: string;
  isFile: boolean;
  getMetadata(): Promise<{ size: number }>;
  getEntries(): Promise<Entry[]>;
  createFolder(name: string): Promise<Entry>;
}
interface Storage {
  getFolder(): Promise<Entry | null>;
  getEntryWithUrl?(url: string): Promise<Entry>;
  createPersistentToken(entry: Entry): Promise<string>;
  getEntryForPersistentToken(token: string): Promise<Entry>;
  getDataFolder(): Promise<{
    getEntry(name: string): Promise<{ read(): Promise<string> }>;
    createFile(
      name: string,
      options: { overwrite: boolean },
    ): Promise<{ write(value: string): Promise<void> }>;
  }>;
}
declare const require: (name: 'uxp') => {
  storage: { localFileSystem: Storage };
};
let root: Entry | undefined;
export async function allowWorkFolder() {
  const storage = require('uxp').storage.localFileSystem;
  const folder = await storage.getFolder();
  if (!folder) return null;
  const token = await storage.createPersistentToken(folder);
  const file = await (await storage.getDataFolder()).createFile(
    'workfolder.json',
    { overwrite: true },
  );
  await file.write(JSON.stringify({ token }));
  root = folder;
  return folder.nativePath;
}
export async function allowWorkFolderAt(path: string) {
  const storage = require('uxp').storage.localFileSystem;
  if (!storage.getEntryWithUrl)
    throw new Error(
      'This UXP version cannot open the BUCK project folder automatically.',
    );
  const normalized = path.replace(/\\/g, '/');
  const url = normalized.startsWith('//')
    ? `file:${normalized}`
    : `file://${normalized.startsWith('/') ? '' : '/'}${normalized
        .split('/')
        .map((part: string) => encodeURIComponent(part))
        .join('/')}`;
  const folder = await storage.getEntryWithUrl(url);
  if (!folder || folder.isFile)
    throw new Error(`BUCK project folder is unavailable: ${path}`);
  const token = await storage.createPersistentToken(folder);
  const file = await (await storage.getDataFolder()).createFile(
    'workfolder.json',
    { overwrite: true },
  );
  await file.write(JSON.stringify({ token }));
  root = folder;
  return folder.nativePath;
}
export async function loadWorkFolder() {
  if (root) return root.nativePath;
  const storage = require('uxp').storage.localFileSystem;
  let file: { read(): Promise<string> };
  try {
    file = await (await storage.getDataFolder()).getEntry('workfolder.json');
  } catch {
    return null;
  }
  try {
    const value = JSON.parse(await file.read());
    if (typeof value.token !== 'string') throw new Error('Missing token');
    root = await storage.getEntryForPersistentToken(value.token);
  } catch {
    throw new Error(
      'Project folder access expired. Choose Allow project folder again.',
    );
  }
  return root.nativePath;
}
export function createWorkfileAccess(
  getRoot: () => Promise<Entry | undefined>,
): WorkfileAccess {
  async function locate(path: string, createParents: boolean) {
    const root = await getRoot();
    if (!root)
      throw new Error(
        'Choose Allow project folder before opening or saving workfiles.',
      );
    const target = projectPath(path),
      base = canonicalPath(root.nativePath);
    const relative = pathRelativeTo(target, base);
    if (!relative)
      throw new Error(
        `Destination: ${target}\nAllowed folder: ${base}\nSelected folder: ${root.nativePath}\nChoose Allow project folder and select the destination's folder using the same mount path. On macOS, /buck/work and /Volumes/work are separate grants.`,
      );
    const parts = relative.split('/');
    let folder = root;
    for (const part of parts.slice(0, -1)) {
      const entries = await folder.getEntries();
      let entry = entries.find(
        (e) => canonicalPath(e.nativePath).split('/').pop() === part,
      );
      if (!entry && createParents) entry = await folder.createFolder(part);
      if (!entry || entry.isFile)
        throw new Error(`Workfile folder is unavailable: ${part}`);
      folder = entry;
    }
    const entries = await folder.getEntries();
    return entries.find(
      (e) =>
        canonicalPath(e.nativePath).split('/').pop() ===
        parts[parts.length - 1],
    );
  }
  return {
    async prepare(path, overwrite) {
      const entry = await locate(path, true);
      if (entry && (!overwrite || !entry.isFile))
        throw new Error(
          'The destination already exists. Choose a new version in Save workfile.',
        );
    },
    async readable(path) {
      const entry = await locate(path, false);
      if (!entry?.isFile)
        throw new Error('The requested project file does not exist.');
    },
    async verify(path) {
      const entry = await locate(path, false);
      if (!entry?.isFile || (await entry.getMetadata()).size <= 0)
        throw new Error('Premiere did not produce a nonempty project file.');
    },
  };
}
export const workfileAccess = createWorkfileAccess(async () => {
  await loadWorkFolder();
  return root;
});
