import type { Client } from '@buck5/uxp-client';
import { canonicalPath } from '../paths';
import { contextApi } from './context';
import type { EditContext } from './types';

export const previewPresetName = 'BUCK_H264_10Mbps.epr';

function itemKey(value: unknown, type: string): string {
  const envelope = value as { item?: unknown } | null;
  const item = (envelope?.item ?? value) as {
    _key?: unknown;
    type?: unknown;
  } | null;
  if (
    !item ||
    !['string', 'number'].includes(typeof item._key) ||
    !String(item._key) ||
    (item.type && item.type !== type)
  )
    throw new Error(
      `BUCK5 returned no valid ${type} key. Check Aquarium before retrying.`,
    );
  return String(item._key);
}

/** BUCK5 daemon contract from the local request collection; absent on the current server. */
export function aquariumPublisher(client: Client) {
  return {
    async createVersion(
      context: EditContext,
      version: number,
      description = '',
    ) {
      if (!Number.isSafeInteger(version) || version < 1)
        throw new Error('A resolved positive output version is required.');
      await contextApi.validate(client, context);
      const response = await client.post({
        url: '/tasks/{task_id}/versions',
        path: { task_id: context.task.id },
        body: {
          versionName: `v${String(version).padStart(3, '0')}`,
          description,
        },
        headers: { 'Content-Type': 'application/json' },
        throwOnError: true,
      });
      return itemKey(response.data, 'Version');
    },
    async upload(versionKey: string, filepath: string) {
      if (!versionKey) throw new Error('A created Version key is required.');
      const path = canonicalPath(filepath);
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 10 * 60_000);
      try {
        const response = await client.post({
          url: '/versions/{version_id}/upload',
          path: { version_id: versionKey },
          body: { filepath: path, name: path.split('/').pop() },
          headers: { 'Content-Type': 'application/json' },
          signal: abort.signal,
          throwOnError: true,
        });
        return itemKey(response.data, 'Media');
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
