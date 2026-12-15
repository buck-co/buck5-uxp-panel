import { canonicalPath, samePath } from '../paths';
import {
  projectPath,
  type WorkfileHost,
  type WorkProject,
} from '../workfiles/types';
import type { PublisherFiles } from './types';

function series(path: string) {
  const normalized = projectPath(path);
  const slash = normalized.lastIndexOf('/');
  const name = normalized.slice(slash + 1, -'.prproj'.length);
  const suffix = /_v(\d+)$/i.exec(name);
  const prefix = suffix ? name.slice(0, suffix.index) : name;
  return {
    parent: normalized.slice(0, slash),
    prefix,
    digits: suffix?.[1] ?? '',
    extension: normalized.slice(-'.prproj'.length),
  };
}

export function currentWorkfileVersion(path: string) {
  if (!path) return undefined;
  const value = Number(series(path).digits);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function workfilePathAtVersion(path: string, version: number) {
  if (!Number.isSafeInteger(version) || version < 1)
    throw new Error('Invalid project version.');
  const { parent, prefix, digits, extension } = series(path);
  const label = String(version).padStart(Math.max(digits.length, 3), '0');
  return canonicalPath(`${parent}/${prefix}_v${label}${extension}`);
}

/** Include the open file even if the server directory listing is stale. */
export function nextWorkfileVersion(path: string, existing: string[]) {
  const { prefix, digits } = series(path);
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const same = new RegExp(`^${escaped}_v(\\d+)\\.prproj$`, 'i');
  let highest = Number(digits);
  for (const entry of existing) {
    const match = same.exec(entry);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  if (!Number.isSafeInteger(highest + 1))
    throw new Error('Workfile version is out of range.');
  return highest + 1;
}

type WorkFolders = Pick<PublisherFiles, 'findFolder'>;
async function workfileFolder(path: string, files: WorkFolders) {
  const { parent } = series(path);
  const folder = await files.findFolder(parent);
  if (!folder || !samePath(folder.nativePath, parent))
    throw new Error(`Workfile folder is unavailable: ${parent}`);
  return folder;
}

export async function workfileMinimum(path: string, files: WorkFolders) {
  if (!path) return 1;
  if (
    !/\/Production\/edits\/work\/[^/]+\/ppro\/[^/]+$/i.test(canonicalPath(path))
  )
    return nextWorkfileVersion(path, []);
  const folder = await workfileFolder(path, files);
  return nextWorkfileVersion(
    path,
    (await folder.getEntries()).map((entry) => entry.name),
  );
}

/** Save exactly the reviewed number. A collision must never silently shift the batch. */
export async function saveWorkfileVersion(
  project: WorkProject,
  version: number,
  files: WorkFolders,
  host: Pick<WorkfileHost, 'saveAs' | 'current'>,
  closed: () => boolean,
) {
  const target = workfilePathAtVersion(project.path, version);
  const folder = await workfileFolder(project.path, files);
  const entries = await folder.getEntries();
  if (
    nextWorkfileVersion(
      project.path,
      entries.map((entry) => entry.name),
    ) > version
  )
    throw new Error('The project version is already taken. Refresh Publisher.');
  if (closed()) throw new Error('Publisher closed.');
  await host.saveAs(project, target);
  const current = await host.current();
  if (!current || !samePath(current.path, target))
    throw new Error(
      `Premiere did not switch to ${target}. Check the workfile before retrying.`,
    );
  const output = (await folder.getEntries()).find((entry) =>
    samePath(entry.nativePath, target),
  );
  if (
    !output ||
    output.isFile === false ||
    (await output.getMetadata()).size <= 0
  )
    throw new Error(`Could not verify the new Premiere project at ${target}.`);
  return current;
}
