import { createClient } from '@buck5/uxp-client';
import inventory from '../../packages/buck5-uxp-client/schema/inventory.json';
import spec from '../../packages/buck5-uxp-client/schema/openapi.json';
import * as sdk from '../../packages/buck5-uxp-client/src/generated/sdk.gen';

/** Runs only against an explicitly identified local test fixture, never BUCK5. */
export async function verifyClientTransport(
  baseUrl: string,
  fixtureId: string,
) {
  if (!/^http:\/\/localhost:[0-9]+$/.test(baseUrl) || !fixtureId)
    throw new Error('Expected a local test fixture.');
  const identity = await (await fetch(`${baseUrl}/_uxp_test_fixture`)).json();
  if (
    identity.fixtureId !== fixtureId ||
    identity.purpose !== 'buck5-uxp-transport-test'
  )
    throw new Error(
      'This is not the transport fixture. No API operations were sent.',
    );
  const client = createClient({
    baseUrl,
    throwOnError: true,
    headers: { 'X-UXP-Fixture': fixtureId },
  });
  let operations = 0;
  for (const operation of inventory.operations) {
    const name =
      operation.operationId[0].toLowerCase() +
      operation.operationId
        .slice(1)
        .replace(/-([a-zA-Z])/g, (_, char: string) => char.toUpperCase());
    const entry = (
      spec.paths as unknown as Record<
        string,
        Record<string, { requestBody?: { content?: Record<string, unknown> } }>
      >
    )[operation.path][operation.method];
    const body = entry.requestBody?.content?.['multipart/form-data']
      ? { file: new Blob(['UXP binary fixture'], { type: 'image/png' }) }
      : entry.requestBody?.content?.['application/json']
        ? { fixture: true, text: 'a b/é', value: false }
        : undefined;
    const fn = (
      sdk as unknown as Record<string, (options: unknown) => Promise<unknown>>
    )[name];
    await fn({
      client,
      path: Object.fromEntries(
        [...operation.path.matchAll(/\{([^}]+)\}/g)].map((match) => [
          match[1],
          'test é',
        ]),
      ),
      query: { fixture: fixtureId },
      body,
    });
    operations++;
  }
  const error = await client.get({
    url: '/_uxp_test_error',
    throwOnError: false,
  });
  if (error.response?.status !== 401 || !error.error)
    throw new Error('HTTP error contract failed.');
  const empty = await client.get({
    url: '/_uxp_test_empty',
    throwOnError: true,
  });
  if (JSON.stringify(empty.data) !== '{}')
    throw new Error('Empty JSON contract failed.');
  return { operations, httpErrors: true, emptyJson: true };
}
