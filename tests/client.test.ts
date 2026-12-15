import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { client, createClient, createDesktopClient } from '@buck5/uxp-client';
import inventory from '../packages/buck5-uxp-client/schema/inventory.json';
import * as sdk from '../packages/buck5-uxp-client/src/generated/sdk.gen';

describe('UXP API transport', () => {
  test('accounts for every pinned operation and invokes its declared method/path', async () => {
    expect(
      createHash('sha256')
        .update(readFileSync('packages/buck5-uxp-client/schema/openapi.json'))
        .digest('hex'),
    ).toBe(inventory.sha256);
    expect(Object.keys(sdk).sort()).toEqual(
      inventory.operations
        .map(
          (op) =>
            op.operationId[0].toLowerCase() +
            op.operationId
              .slice(1)
              .replace(/-([a-zA-Z])/g, (_, char: string) => char.toUpperCase()),
        )
        .sort(),
    );
    for (const operation of inventory.operations) {
      const name =
        operation.operationId[0].toLowerCase() +
        operation.operationId
          .slice(1)
          .replace(/-([a-zA-Z])/g, (_, char: string) => char.toUpperCase());
      const fn = (
        sdk as unknown as Record<string, (options: unknown) => Promise<unknown>>
      )[name];
      let sent = false;
      const client = createClient({
        baseUrl: 'http://127.0.0.1:12345',
        fetch: (async (url, init) => {
          sent = true;
          expect(typeof url).toBe('string');
          expect('signal' in (init ?? {})).toBe(false);
          expect(url).toBe(
            `http://127.0.0.1:12345${operation.path.replace(/\{[^}]+\}/g, 'a%20b%2F%C3%A9')}`,
          );
          expect(init?.method).toBe(operation.method.toUpperCase());
          return new Response('{}', {
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch,
      });
      const path = Object.fromEntries(
        [...operation.path.matchAll(/\{([^}]+)\}/g)].map((match) => [
          match[1],
          'a b/é',
        ]),
      );
      await fn({ client, path });
      expect(sent).toBe(true);
    }
  });

  test('serializes queries/JSON and runs interceptors without browser Request', async () => {
    const client = createClient({
      baseUrl: 'http://127.0.0.1:12345',
      fetch: (async (url, init) => {
        expect(url).toBe(
          'http://127.0.0.1:12345/items?tags=a%20b&tags=%C3%A9&filter[active]=true',
        );
        if (!init) throw new Error('Missing request init');
        expect(init.body).toBe('{"value":false}');
        expect((init.headers as Record<string, string>)['x-buck-app']).toBe(
          'premiere-uxp',
        );
        return new Response('', {
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });
    client.interceptors.request.use((request) => {
      request.headers.set('X-BUCK-APP', 'premiere-uxp');
      return request;
    });
    const result = await client.post({
      url: '/items',
      query: { tags: ['a b', 'é'], filter: { active: true }, omit: undefined },
      body: { value: false },
    });
    expect(result.data).toEqual({});
    expect(result.request?.constructor.name).toBe('UxpRequest');
  });

  test('preserves throwing/nonthrowing HTTP errors and error interceptors', async () => {
    const client = createClient({
      throwOnError: true,
      fetch: (async () =>
        new Response('{"detail":"expired"}', {
          status: 401,
        })) as unknown as typeof fetch,
    });
    let errors = 0;
    client.interceptors.error.use((error, response) => {
      errors++;
      expect(response?.status).toBe(401);
      return error;
    });
    await expect(client.get({ url: '/auth/profile' })).rejects.toEqual({
      detail: 'expired',
    });
    const result = await client.get({
      url: '/auth/profile',
      throwOnError: false,
    });
    expect(result.error).toEqual({ detail: 'expired' });
    expect(result.response?.status).toBe(401);
    expect(errors).toBe(2);
  });

  test('preserves multipart body rather than JSON-encoding a file', async () => {
    const client = createClient({
      fetch: (async (_url, init) => {
        if (!init) throw new Error('Missing request init');
        expect(init.body).toBeInstanceOf(FormData);
        expect(
          (init.headers as Record<string, string>)['content-type'],
        ).toBeUndefined();
        const entries = [...(init.body as FormData).entries()];
        expect(entries.length).toBeGreaterThan(0);
        return new Response('{}', {
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });
    await sdk.postAdvancedItemsByKeyThumbnail({
      client,
      path: { key: 'test-only' },
      body: { file: new Blob(['fixture'], { type: 'image/png' }) },
    });
  });
});

test('Desktop client uses package configuration and isolates launch endpoint overrides', () => {
  const original = client.getConfig();
  try {
    client.setConfig({ baseUrl: 'http://localhost:41000' });
    const configured = createDesktopClient();
    const launched = createDesktopClient('http://localhost:42000');
    client.setConfig({ baseUrl: 'http://localhost:43000' });
    expect(configured.getConfig().baseUrl).toBe('http://localhost:41000');
    expect(launched.getConfig().baseUrl).toBe('http://localhost:42000');
  } finally {
    client.setConfig(original);
  }
});
