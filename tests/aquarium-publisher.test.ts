import { expect, test } from 'bun:test';
import { createClient } from '@buck5/uxp-client';
import { aquariumPublisher } from '../src/publisher/aquarium';

test('Version creation validates the selected Task and uses its key; both uploads use the returned Version', async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const context = {
    editGroup: { id: 'group', name: 'Group', type: 'Group' },
    project: { id: 'project-key', name: 'Project', type: 'Project' },
    edit: { id: 'edit-key', name: 'Edit', type: 'Edit' },
    task: { id: 'task-key', name: 'Online', type: 'Task' },
  };
  const client = createClient({
    baseUrl: 'http://localhost:1234',
    fetch: (async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      const value = String(url).endsWith('/project-key')
        ? [
            {
              editKey: 'edit-key',
              editName: 'Edit',
              editGroup: [{ editGroupKey: 'group', editGroupName: 'Group' }],
              tasks: [{ taskKey: 'task-key', taskName: 'Online' }],
            },
          ]
        : String(url).endsWith('/edit-key')
          ? [{ _key: 'task-key', type: 'Task', data: { name: 'Online' } }]
          : String(url).endsWith('/versions')
            ? { item: { _key: 'version-key', type: 'Version' } }
            : { _key: 'media-key', type: 'Media' };
      return new Response(JSON.stringify(value), {
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch,
  });
  const api = aquariumPublisher(client);
  const key = await api.createVersion(context, 3, 'Review');
  await api.upload(key, '/buck/work/edit_v003.otio');
  await api.upload(key, '/buck/work/edit_v003.mp4');
  expect(calls[1]).toEqual({
    url: 'http://localhost:1234/tasks/task-key/versions',
    body: { versionName: 'v003', description: 'Review' },
  });
  expect(calls.slice(2).map((call) => call.url)).toEqual([
    'http://localhost:1234/versions/version-key/upload',
    'http://localhost:1234/versions/version-key/upload',
  ]);
  expect(calls.slice(2).map((call) => call.body.name)).toEqual([
    'edit_v003.otio',
    'edit_v003.mp4',
  ]);
});

test('an uncertain upload fails without automatic retries', async () => {
  let calls = 0;
  const api = aquariumPublisher(
    createClient({
      baseUrl: 'http://localhost:1234',
      fetch: (async () => {
        calls++;
        throw new Error('Connection lost');
      }) as unknown as typeof fetch,
    }),
  );
  await expect(api.upload('version', '/buck/edit.mp4')).rejects.toThrow(
    'Connection lost',
  );
  expect(calls).toBe(1);
});
