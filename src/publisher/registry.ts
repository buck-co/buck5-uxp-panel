import { type Client, postTasksByTaskIdPublishfiles } from '@buck5/uxp-client';
import { canonicalPath } from '../paths';
import { aquariumPublisher, itemKey, type ReadMedia } from './aquarium';
import { contextApi } from './context';
import type { EditContext } from './types';

/**
 * PublishFile filetypes for the three render outputs. Shared with the future
 * Resolve driver (see docs/PUBLISHER.md, "Shared conventions"); confirm the
 * names with production before the first real publish.
 */
export const renderFiletypes = {
  mov: 'Edit Master',
  mp4: 'Edit Review',
  otio: 'OpenTimelineIO',
} as const;
export type RenderOutput = keyof typeof renderFiletypes;

/** `<creative>_<edit>_<task>`: one PublishFile group per rendered edit task. */
export function publishGroup(context: EditContext) {
  return `${context.editGroup.name}_${context.edit.name}_${context.task.name}`;
}

export interface RegisterFile {
  kind: RenderOutput;
  path: string;
  version: number;
}

/** Aquarium writes a production publish makes. Injected so tests can fake them. */
export interface PublishRegistry {
  /** Creates one PublishFile and returns its key. */
  registerFile(
    context: EditContext,
    file: RegisterFile,
    comment?: string,
  ): Promise<string>;
  /** Creates a Task Version and returns its key. */
  createVersion(
    context: EditContext,
    version: number,
    description: string,
  ): Promise<string>;
  /** Uploads one local file as Media of a Version and returns the Media key. */
  upload(versionKey: string, path: string): Promise<string>;
  /** Confirm the Media name separately so a failed rename never repeats an upload. */
  ensureMediaName(mediaKey: string, path: string): Promise<void>;
}

/** True when the daemon lacks the route (404/405), not when a write failed. */
export function isMissingRoute(error: unknown): boolean {
  const value = error as {
    status?: unknown;
    response?: { status?: unknown };
    message?: unknown;
  } | null;
  const status = Number(value?.status ?? value?.response?.status);
  if (status === 404 || status === 405) return true;
  return /\b(404|405)\b|not found/i.test(String(value?.message ?? value ?? ''));
}

export function aquariumRegistry(
  client: Client,
  readMedia: ReadMedia,
  softwareId?: string | null,
): PublishRegistry {
  const versions = aquariumPublisher(client, readMedia);
  return {
    async registerFile(context, file, comment) {
      if (!Number.isSafeInteger(file.version) || file.version < 1)
        throw new Error('A resolved positive output version is required.');
      const current = await contextApi.validate(client, context);
      if (
        current.editGroup.name !== context.editGroup.name ||
        current.edit.name !== context.edit.name ||
        current.task.name !== context.task.name
      )
        throw new Error(
          'The Aquarium destination changed after handoff. Check the rendered files before continuing.',
        );
      const path = canonicalPath(file.path);
      const name = path.split('/').pop() ?? path;
      const response = await postTasksByTaskIdPublishfiles({
        client,
        path: { task_id: context.task.id },
        query: { group: publishGroup(context) },
        body: {
          name: name.replace(/\.[^.]+$/, ''),
          filepath: path,
          filetype: renderFiletypes[file.kind],
          extension: `.${file.kind}`,
          version: file.version,
          ...(softwareId ? { softwareId } : {}),
          ...(comment ? { comment } : {}),
        },
        throwOnError: true,
      });
      // The PublishFile type name is not fixed by the schema: accept any key.
      return itemKey(response.data, 'PublishFile', false);
    },
    createVersion: (context, version, description) =>
      versions.createVersion(context, version, description),
    upload: versions.upload,
    ensureMediaName: versions.ensureMediaName,
  };
}
