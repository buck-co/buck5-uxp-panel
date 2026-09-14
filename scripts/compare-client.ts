// Compare the new transport with a local @buck5/client checkout without network.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@buck5/uxp-client';
import ts from 'typescript';
import inventory from '../packages/buck5-uxp-client/schema/inventory.json';
import * as sdk from '../packages/buck5-uxp-client/src/generated/sdk.gen';

const baseline = process.argv[2];
if (!baseline)
  throw new Error('Pass the original buck5-client/src/buck-client directory.');
const original = await import(
  pathToFileURL(resolve(baseline, 'sdk.gen.ts')).href
);
const originalTransport = await import(
  pathToFileURL(resolve(baseline, 'client/index.ts')).href
);
const spec = JSON.parse(
  await readFile('packages/buck5-uxp-client/schema/openapi.json', 'utf8'),
);

async function capture(input: RequestInfo | URL, init?: RequestInit) {
  const request = input instanceof Request ? input : new Request(input, init);
  const headers = Object.fromEntries(request.headers.entries());
  let body: unknown;
  if (request.headers.get('Content-Type')?.startsWith('multipart/form-data')) {
    delete headers['content-type'];
    body = await Promise.all(
      [...(await request.formData()).entries()].map(async ([key, value]) => [
        key,
        typeof value === 'string'
          ? value
          : {
              type: (value as unknown as File).type,
              name: (value as unknown as File).name,
              contents: await (value as unknown as File).text(),
            },
      ]),
    );
  } else body = await request.text();
  return { url: request.url, method: request.method, headers, body };
}
for (const operation of inventory.operations) {
  const name =
    operation.operationId[0].toLowerCase() +
    operation.operationId
      .slice(1)
      .replace(/-([a-zA-Z])/g, (_, char: string) => char.toUpperCase());
  const options = {
    path: Object.fromEntries(
      [...operation.path.matchAll(/\{([^}]+)\}/g)].map((match) => [
        match[1],
        'a b/é',
      ]),
    ),
    query: { tags: ['one', 'é'], filter: { active: false }, omit: undefined },
    body: undefined as unknown,
  };
  const content =
    spec.paths[operation.path][operation.method].requestBody?.content;
  if (content?.['application/json'])
    options.body = { fixture: true, value: 0, text: 'é' };
  if (content?.['multipart/form-data'])
    options.body = { file: new Blob(['fixture'], { type: 'image/png' }) };
  async function record(
    factory: typeof createClient,
    fn: (options: unknown) => Promise<unknown>,
  ) {
    let sent: unknown;
    const client = factory({
      baseUrl: 'http://127.0.0.1:12345',
      fetch: (async (input, init) => {
        sent = await capture(input, init);
        return new Response('{}', {
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });
    await fn({ ...options, client });
    assert.ok(sent, `${name} did not issue a request`);
    return sent;
  }
  assert.deepEqual(
    await record(
      createClient,
      (
        sdk as unknown as Record<string, (options: unknown) => Promise<unknown>>
      )[name],
    ),
    await record(originalTransport.createClient, original[name]),
    name,
  );
}
async function declarations(path: string) {
  const source = ts.createSourceFile(
    path,
    await readFile(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const printer = ts.createPrinter({ removeComments: true });
  return new Map(
    source.statements
      .filter(ts.isTypeAliasDeclaration)
      .filter((node) => node.name.text !== 'ClientOptions')
      .map((node) => [
        node.name.text,
        printer
          .printNode(ts.EmitHint.Unspecified, node.type, source)
          .replace(/\s/g, ''),
      ]),
  );
}
const originalTypes = await declarations(resolve(baseline, 'types.gen.ts'));
assert.deepEqual(
  await declarations('packages/buck5-uxp-client/src/generated/types.gen.ts'),
  originalTypes,
);
console.log(
  `Parity passed: ${inventory.operations.length} captured requests (including JSON and multipart); ${originalTypes.size} model/operation type declarations. ClientOptions intentionally has no default backend URL. No network requests were issued.`,
);
