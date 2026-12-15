import {
  type Client,
  getMediaByMediaId,
  patchAdvancedItemsByKey,
  postTasksByTaskIdVersions,
  postVersionsByVersionIdUpload,
} from '@buck5/uxp-client';
import { canonicalPath } from '../paths';
import { contextApi } from './context';
import type { EditContext } from './types';

export type ReadMedia = (path: string) => Promise<ArrayBuffer>;

/** The created item's key. `strict` also requires Aquarium to report `type`. */
export function itemKey(value: unknown, type: string, strict = true): string {
  const envelope = value as { item?: unknown } | null;
  const item = (envelope?.item ?? value) as {
    _key?: unknown;
    type?: unknown;
  } | null;
  if (
    !item ||
    !['string', 'number'].includes(typeof item._key) ||
    !String(item._key) ||
    (strict && item.type && item.type !== type)
  )
    throw new Error(
      `BUCK5 returned no valid ${type} key. Check Aquarium before retrying.`,
    );
  return String(item._key);
}

function attachmentName(path: string) {
  const name = canonicalPath(path).split('/').pop();
  if (!name || !/\.(mp4|otio)$/i.test(name))
    throw new Error('Only MP4 and OTIO may be attached to a Version.');
  if (name.includes('"') || name.includes('\x7f'))
    throw new Error('Invalid character in the attachment filename.');
  return name;
}

// UXP can send filename="blob" even with FormData.append(file, blob, name).
// BUCK5 forwards the multipart body verbatim, so own the file part header.
function mediaBody(name: string, bytes: ArrayBuffer) {
  const boundary = `buck5-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
  const type = /\.mp4$/i.test(name) ? 'video/mp4' : 'application/octet-stream';
  const header = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`;
  return new Blob([header, bytes, `\r\n--${boundary}--\r\n`], {
    type: `multipart/form-data; boundary=${boundary}`,
  });
}

/** Use the generated Version schema and upload actual media bytes as multipart. */
export function aquariumPublisher(client: Client, readMedia: ReadMedia) {
  return {
    async createVersion(
      context: EditContext,
      version: number,
      description = '',
    ) {
      if (!Number.isSafeInteger(version) || version < 1)
        throw new Error('A resolved positive output version is required.');
      await contextApi.validate(client, context);
      const response = await postTasksByTaskIdVersions({
        client,
        path: { task_id: context.task.id },
        body: {
          name: `v${String(version).padStart(3, '0')}`,
          description,
        },

        throwOnError: true,
      });
      return itemKey(response.data, 'Version');
    },
    async upload(versionKey: string, filepath: string) {
      if (!versionKey) throw new Error('A created Version key is required.');
      const path = canonicalPath(filepath);
      const name = attachmentName(path);
      const bytes = await readMedia(path);
      if (!bytes.byteLength) throw new Error('Cannot upload empty media.');
      const multipart = mediaBody(name, bytes);
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 10 * 60_000);
      try {
        const response = await postVersionsByVersionIdUpload({
          client,
          path: { version_id: versionKey },
          headers: { 'Content-Type': multipart.type },
          body: { file: multipart },
          bodySerializer: () => multipart,
          signal: abort.signal,
          throwOnError: true,
        });
        return itemKey(response.data, 'Media');
      } finally {
        clearTimeout(timer);
      }
    },
    async ensureMediaName(mediaKey: string, filepath: string) {
      const name = attachmentName(filepath);
      const extension = name.slice(name.lastIndexOf('.') + 1);
      async function read() {
        const { data: item } = await getMediaByMediaId({
          client,
          path: { media_id: mediaKey },
          throwOnError: true,
        });
        if (
          itemKey(item, 'Media') !== mediaKey ||
          item.type !== 'Media' ||
          !item.data
        )
          throw new Error(`Cannot verify Media ${mediaKey} for ${name}.`);
        return item.data;
      }
      const current = await read();
      // Shot Tracker checks extension before originalname and name.
      const changes: Record<string, string> = {};
      if (current.name !== name) changes.name = name;
      if (current.originalname !== name) changes.originalname = name;
      if (
        current.extension?.replace(/^\./, '').toLowerCase() !==
        extension.toLowerCase()
      )
        changes.extension = extension;
      if (!Object.keys(changes).length) return;
      // BUCK5 passes the body directly to Aquarium's update_data(). Wrapping
      // the fields in { data } would target item.data.data instead of item.data.
      await patchAdvancedItemsByKey({
        client,
        path: { key: mediaKey },
        body: changes,
        throwOnError: true,
      });
      const saved = await read();
      if (
        saved.name !== name ||
        saved.originalname !== name ||
        saved.extension?.replace(/^\./, '').toLowerCase() !==
          extension.toLowerCase()
      )
        throw new Error(
          `Aquarium did not retain the filename ${name} on Media ${mediaKey}.`,
        );
    },
  };
}
