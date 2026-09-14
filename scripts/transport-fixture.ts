import { mkdir } from 'node:fs/promises';

await mkdir('.local', { recursive: true });
const fixtureId = crypto.randomUUID();
let count = 0,
  json = 0,
  multipart = 0;
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/_uxp_test_fixture')
      return Response.json({ fixtureId, purpose: 'buck5-uxp-transport-test' });
    if (request.headers.get('x-uxp-fixture') !== fixtureId)
      return new Response('wrong fixture', { status: 403 });
    if (url.pathname === '/_uxp_test_error')
      return Response.json({ detail: 'fixture expired' }, { status: 401 });
    if (url.pathname === '/_uxp_test_empty')
      return new Response('', {
        headers: { 'content-type': 'application/json' },
      });
    try {
      const type = request.headers.get('content-type') ?? '';
      if (type.includes('application/json')) {
        const body = await request.json();
        if (body.text !== 'a b/é' || body.value !== false)
          throw new Error('JSON body corrupted');
        json++;
      }
      if (type.includes('multipart/form-data')) {
        const form = await request.formData();
        const file = form.get('file');
        if (
          typeof file === 'string' ||
          !file ||
          (await file.text()) !== 'UXP binary fixture'
        )
          throw new Error('Multipart corrupted');
        multipart++;
      }
      count++;
      await Bun.write(
        '.local/transport-result.json',
        JSON.stringify({ count, json, multipart }),
      );
      return Response.json({});
    } catch (error) {
      console.error(String(error));
      return Response.json({ detail: String(error) }, { status: 400 });
    }
  },
});
await Bun.write(
  '.local/transport-target.json',
  JSON.stringify({ baseUrl: `http://localhost:${server.port}`, fixtureId }),
);
console.log(
  JSON.stringify({ baseUrl: `http://localhost:${server.port}`, fixtureId }),
);
