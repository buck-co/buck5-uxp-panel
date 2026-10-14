import { expect, test } from 'bun:test';
import { createClient, postTemplatesFormat } from '@buck5/uxp-client';
import { errorMessage, reportApiErrors } from '../src/connection/errors';

test('JSON errors display details and field validation messages without coercing objects', () => {
  expect(errorMessage({ detail: 'Template not found' })).toBe(
    'Template not found',
  );
  expect(
    errorMessage({
      detail: [
        {
          loc: ['body', 'data', 'edit'],
          msg: 'Input should be a valid string',
          input: { secret: 'not for display' },
        },
      ],
    }),
  ).toBe('body.data.edit: Input should be a valid string');
  expect(errorMessage(new Error('Host unavailable'))).toBe('Host unavailable');
  expect(errorMessage({ error: { message: 'Cannot read versions' } })).toBe(
    'Cannot read versions',
  );
  const circular: Record<string, unknown> = {};
  circular.detail = circular;
  expect(errorMessage(circular)).toBe('Circular error response');
});

test('application API errors retain HTTP status and endpoint without changing the generated client', async () => {
  const client = reportApiErrors(
    createClient({
      baseUrl: 'http://localhost:1234',
      throwOnError: true,
      fetch: (async (_url: RequestInfo | URL) =>
        new Response(JSON.stringify({ detail: 'ppro_edit_render not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    }),
  );
  await expect(
    postTemplatesFormat({
      client,
      body: {
        templateName: 'ppro_edit_render',
        data: { edit: 'CraterLake_15', task: 'conform' },
      },
    }),
  ).rejects.toThrow(
    'POST http://localhost:1234/templates/format — HTTP 404: ppro_edit_render not found',
  );
});
