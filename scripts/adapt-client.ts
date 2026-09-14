// Run after the pinned generator. Fail loudly if its transport changes.

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const root = 'packages/buck5-uxp-client';
const target = `${root}/src/generated/client/client.gen.ts`;
let source = await readFile(target, 'utf8');
function replace(before: string, after: string) {
  if (!source.includes(before)) throw new Error(`Generator changed: ${before}`);
  source = source.replace(before, after);
}
replace(
  "import { createSseClient } from '../core/serverSentEvents.gen';",
  "import { UxpRequest as Request } from '../../request';",
);
replace(
  'response = await _fetch(request);',
  'response = await _fetch(request.url, request.toInit());',
);
// Preserve successful empty-body handling supplied by this generator version.
if (!source.includes('data = text ? JSON.parse(text) : {};'))
  throw new Error('Empty-body behavior changed');
const start = source.indexOf('  const makeSseFn =');
const end = source.indexOf('  const _buildUrl:', start);
if (start < 0 || end < 0) throw new Error('SSE generator layout changed');
source =
  source.slice(0, start) +
  `  const makeSseFn = (_method: Uppercase<HttpMethod>) => async () => {\n    throw new Error('SSE is not supported by @buck5/uxp-client; no supplied API operation uses SSE.');\n  };\n\n` +
  source.slice(end);
await writeFile(target, source);
const typesPath = `${root}/src/generated/client/types.gen.ts`;
await writeFile(
  typesPath,
  "import type { UxpRequest as Request } from '../../request';\n" +
    (await readFile(typesPath, 'utf8')),
);
const schema = await readFile(`${root}/schema/openapi.json`, 'utf8');
const spec = JSON.parse(schema);
const methods = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
  'trace',
]);
const operations = Object.entries(spec.paths).flatMap(([path, value]) =>
  Object.entries(value as Record<string, { operationId: string }>)
    .filter(([method]) => methods.has(method))
    .map(([method, operation]) => ({
      path,
      method,
      operationId: operation.operationId,
    })),
);
await writeFile(
  `${root}/schema/inventory.json`,
  `${JSON.stringify(
    {
      generator: '@hey-api/openapi-ts@0.98.2',
      sha256: createHash('sha256').update(schema).digest('hex'),
      operations,
    },
    null,
    2,
  )}\n`,
);
console.log(`Adapted UXP transport; ${operations.length} operations pinned.`);
