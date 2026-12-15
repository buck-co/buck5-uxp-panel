import { expect, test } from 'bun:test';
import { createClient } from '@buck5/uxp-client';
import { aquariumPublisher } from '../src/publisher/aquarium';

test('Version creation validates the selected Task and uses its key; both uploads use the returned Version', async () => {
  const files: File[] = [];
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
      const multipart = String(url).endsWith('/upload')
        ? await new Request(String(url), init).formData()
        : null;
      if (multipart) files.push(multipart.get('file') as File);
      calls.push({
        url: String(url),
        body: multipart ? {} : JSON.parse(String(init?.body)),
      });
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
  const api = aquariumPublisher(
    client,
    async () => new Uint8Array([70, 71]).buffer,
  );
  const key = await api.createVersion(context, 3, 'Review');
  await api.upload(key, '/buck/work/edit_v003.otio');
  await api.upload(key, '/buck/work/edit_v003.mp4');
  expect(calls[1]).toEqual({
    url: 'http://localhost:1234/tasks/task-key/versions',
    body: { name: 'v003', description: 'Review' },
  });
  expect(calls.slice(2).map((call) => call.url)).toEqual([
    'http://localhost:1234/versions/version-key/upload',
    'http://localhost:1234/versions/version-key/upload',
  ]);
  expect(await files[0].text()).toBe('FG');
  await expect(api.upload(key, '/buck/work/edit_v003.mov')).rejects.toThrow(
    'Only MP4',
  );
  expect(files.map((file) => file.name)).toEqual([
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
    async () => new Uint8Array([1]).buffer,
  );
  await expect(api.upload('version', '/buck/edit.mp4')).rejects.toThrow(
    'Connection lost',
  );
  expect(calls).toBe(1);
});

test('the BUCK5 client sends the exact MP4 and OTIO basenames and bytes over HTTP', async () => {
  const received: {
    name: string;
    type: string;
    bytes: number[];
    path: string;
  }[] = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      // Bun normalizes an octet-stream File's type to an empty string.
      // Check the actual part header independently of its multipart parser.
      const header = (await request.clone().text()).split('\r\n\r\n', 1)[0];
      const data = await request.formData();
      const file = data.get('file');
      if (!(file instanceof File)) return new Response(null, { status: 400 });
      received.push({
        name: file.name,
        type: header.match(/\r\nContent-Type: ([^\r\n]+)/i)?.[1] ?? '',
        bytes: [...new Uint8Array(await file.arrayBuffer())],
        path: new URL(request.url).pathname,
      });
      return Response.json({ _key: String(received.length), type: 'Media' });
    },
  });
  try {
    const movie = new Uint8Array([0, 13, 10, 255, 128, 0, 254]);
    const cut = new TextEncoder().encode(
      '{"OTIO_SCHEMA":"Timeline.1","name":"Cut"}\n',
    );
    const api = aquariumPublisher(
      createClient({ baseUrl: `http://127.0.0.1:${server.port}` }),
      async (path) => (path.endsWith('.otio') ? cut.buffer : movie.buffer),
    );
    await api.upload(
      '42',
      String.raw`C:\BUCK Work\Creative_Edit 15_conform_v011.mp4`,
    );
    await api.upload('42', '/buck/work/Café_Edit 15_conform_v011.otio');
    expect(received).toEqual([
      {
        name: 'Creative_Edit 15_conform_v011.mp4',
        type: 'video/mp4',
        bytes: [...movie],
        path: '/versions/42/upload',
      },
      {
        name: 'Café_Edit 15_conform_v011.otio',
        type: 'application/octet-stream',
        bytes: [...cut],
        path: '/versions/42/upload',
      },
    ]);
  } finally {
    server.stop(true);
  }
});

test('the Version upload can return blob for both files and BUCK5 applies flat Media data patches', async () => {
  const items = new Map<string, Record<string, string>>();
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (request.method === 'POST' && path === '/versions/42/upload') {
        const key = String(items.size + 1);
        const data = {
          name: 'blob',
          originalname: 'blob',
          extension: '',
          filename: `stored-${key}`,
        };
        items.set(key, data);
        return Response.json({ item: { _key: key, type: 'Media', data } });
      }
      const key = path.split('/').pop() ?? '';
      const data = items.get(key);
      if (data && request.method === 'GET' && path === `/media/${key}`)
        return Response.json({ _key: key, type: 'Media', data });
      if (
        data &&
        request.method === 'PATCH' &&
        path === `/advanced/items/${key}`
      ) {
        // The daemon passes the body directly to update_data().
        Object.assign(data, await request.json());
        return Response.json({});
      }
      return new Response(null, { status: 404 });
    },
  });
  try {
    const api = aquariumPublisher(
      createClient({ baseUrl: `http://127.0.0.1:${server.port}` }),
      async () => new Uint8Array([1]).buffer,
    );
    for (const ext of ['mp4', 'otio']) {
      const name = `Creative_Edit_conform_v013.${ext}`;
      const path = `/buck/work/${name}`;
      const key = await api.upload('42', path);
      await api.ensureMediaName(key, path);
      expect(items.get(key)).toEqual({
        name,
        originalname: name,
        extension: ext,
        filename: `stored-${key}`,
      });
    }
    expect(items.size).toBe(2);
  } finally {
    server.stop(true);
  }
});

test('object naming corrects only mismatched Media metadata and verifies the stored name', async () => {
  const calls: string[] = [];
  const media = {
    name: 'blob',
    originalname: 'edit_v003.otio',
    extension: 'json',
    url: 'untouched',
  };
  const api = aquariumPublisher(
    createClient({
      baseUrl: 'http://localhost:1234',
      fetch: (async (url, init) => {
        calls.push(`${init?.method} ${new URL(String(url)).pathname}`);
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body));
          expect(body).toEqual({ name: 'edit_v003.otio', extension: 'otio' });
          Object.assign(media, body);
          return Response.json({});
        }
        return Response.json({ _key: 'media-1', type: 'Media', data: media });
      }) as typeof fetch,
    }),
    async () => {
      throw new Error('Unexpected upload');
    },
  );
  await api.ensureMediaName('media-1', '/buck/edit_v003.otio');
  expect(calls).toEqual([
    'GET /media/media-1',
    'PATCH /advanced/items/media-1',
    'GET /media/media-1',
  ]);
  expect(media.url).toBe('untouched');
  await api.ensureMediaName('media-1', '/buck/edit_v003.otio');
  expect(calls.slice(3)).toEqual(['GET /media/media-1']);
});

test('a mismatched Media key cannot be renamed and a silent rename failure blocks delivery', async () => {
  let writes = 0;
  const api = aquariumPublisher(
    createClient({
      baseUrl: 'http://localhost:1234',
      fetch: (async (_url, init) => {
        if (init?.method === 'PATCH') writes++;
        return Response.json({
          _key: 'media-1',
          type: 'Media',
          data: { name: 'blob' },
        });
      }) as typeof fetch,
    }),
    async () => {
      throw new Error('Unexpected upload');
    },
  );
  await expect(api.ensureMediaName('other', '/buck/edit.mp4')).rejects.toThrow(
    'Cannot verify',
  );
  expect(writes).toBe(0);
  await expect(
    api.ensureMediaName('media-1', '/buck/edit.mp4'),
  ).rejects.toThrow('did not retain');
  expect(writes).toBe(1);
});
