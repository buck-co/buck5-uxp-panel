import { canonicalPath, pathRelativeTo } from '../paths';
import type { Destination } from './plan';
import type { ExportFolder, PublisherFiles } from './types';

async function createChild(parent: ExportFolder, name: string, path: string) {
  if (!parent.createFolder)
    throw new Error(`Cannot create output folder: ${path}`);
  const child = await parent.createFolder(name);
  if (canonicalPath(child.nativePath) !== path)
    throw new Error(`Unexpected destination folder. Expected ${path}.`);
  return child;
}

// Preserve the picker's grant. Reopening a newly created folder by file URL
// can double-escape spaces in Premiere. Share only this run's parent handles.
function rehearsalParents(root: ExportFolder) {
  const folders = new Map<string, Promise<ExportFolder>>();
  return async (path: string) => {
    const suffix = pathRelativeTo(path, root.nativePath);
    if (!suffix)
      throw new Error('Expected a folder inside the rehearsal root.');
    let parent = root;
    for (const name of suffix.split('/')) {
      const next = canonicalPath(`${parent.nativePath}/${name}`);
      let pending = folders.get(next);
      if (!pending) {
        pending = createChild(parent, name, next);
        folders.set(next, pending);
        // A failed creation must not poison the next Desktop retry.
        void pending.catch(() => folders.delete(next));
      }
      parent = await pending;
    }
    return parent;
  };
}

/** Resolve permissions now, create version directories only when Desktop executes OTIO. */
export function prepareDelivery(
  destinations: Map<string, Destination>,
  files: Pick<PublisherFiles, 'findFolder' | 'resolveFolder'>,
  rehearsal: ExportFolder | null,
) {
  const run = `BUCK5 Rehearsal ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const localParent = rehearsal && rehearsalParents(rehearsal);
  for (const { output } of destinations.values()) {
    if (rehearsal) {
      const index = output.path.indexOf('/Production/edits/render/');
      if (index < 0) throw new Error('Expected a BUCK editorial output.');
      output.path = canonicalPath(
        `${rehearsal.nativePath}/${run}${output.path.slice(index)}`,
      );
    }
    const path = output.path.slice(0, output.path.lastIndexOf('/'));
    const parentPath = path.slice(0, path.lastIndexOf('/'));
    const version = path.slice(path.lastIndexOf('/') + 1);
    let granted: ExportFolder | null = null;
    output.folder = {
      nativePath: path,
      async getEntries() {
        if (granted) return granted.getEntries();
        if (localParent) return [];
        const current = await files.findFolder(path);
        return current ? current.getEntries() : [];
      },
      async prepare() {
        if (granted) return;
        const local = localParent && (await localParent(parentPath));
        const exists = local
          ? (await local.getEntries()).some((entry) => entry.name === version)
          : await files.findFolder(path);
        if (exists)
          throw new Error(
            `The version folder now exists. Refresh before publishing: ${path}`,
          );
        const parent = local ?? (await files.resolveFolder(parentPath));
        granted = await createChild(parent, version, path);
      },
    };
  }
}
