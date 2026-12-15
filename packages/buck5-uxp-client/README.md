# @buck5/uxp-client

Internal UXP-compatible BUCK5 API client generated from an OpenAPI snapshot of the Pipeline API (refreshed 2026-11-12 from Desktop 0.14.5's API; paths match upstream `@buck5/client` at BUCK5 tag 0.14.5). The panel consumes this local workspace package; it can be moved into BUCK5's monorepo without changing its package import name.

```ts
import { createClient, getAuthProfile } from '@buck5/uxp-client';

const client = createClient({
  baseUrl: 'http://localhost:YOUR_DESKTOP_API_PORT',
  throwOnError: true,
  headers: { 'X-BUCK-APP': 'premiere-uxp' },
});
const { data } = await getAuthProfile({ client });
```

From the panel repository, `bun run generate:client` uses pinned `@hey-api/openapi-ts@0.98.2`, then `scripts/adapt-client.ts` applies checked transport changes. `schema/inventory.json` records the input hash and all 197 operation IDs/methods/paths. Generated code is checked in, so normal builds do not need a generator or backend connection.

The singleton retains `throwOnError: true`. Per-call clients, path/query/body options, headers, serialization, request/response/error interceptors, validators, response transformers, result fields and nonthrowing errors use the generated client's behavior. No backend URL or credentials are baked into this package. Factory configuration remains explicit, as in the original `createClient` API.

## Transport differences

- Fetch receives a URL and `RequestInit`, avoiding reliance on a browser `Request` object as fetch input.
- Request interceptors and result metadata use `UxpRequest`: mutable `url`, `method`, `headers`, `body`, and `signal`. Browser Request streaming, clone, and body-consumption methods are not advertised. Existing interceptors that only change headers or read URL/method work; consumers depending on browser Request identity must adapt.
- Absent optional fetch fields are omitted. In actual Premiere UXP, passing `signal: undefined` caused an internal `addEventListener` exception.
- Successful empty JSON bodies resolve to `{}`, matching the inspected BUCK5 client.
- Native Headers, Blob, and FormData are used. Multipart thumbnail serialization was exercised inside Premiere against an isolated local fixture, including binary content verification.
- SSE calls reject explicitly. The supplied API declares no SSE operations. This package does not promise arbitrary browser streaming compatibility.

## Verification

`bun run compare:client -- /path/to/buck5-client/src/buck-client` compares 197 captured requests, including JSON and multipart, and 1080 model/operation type declarations with the original SDK. It performs no network requests. The only excluded generated type is `ClientOptions`, whose original fixed default backend URL is intentionally absent here.

All 149 operations of the previous (2026-09) snapshot also executed inside Premiere 26.5 against a local fixture; the 197-operation snapshot has not been re-run natively. That run verified 49 JSON bodies and one multipart file. Actual Desktop status/profile calls and bridge connectivity were checked separately. These checks establish transport compatibility, not authorization or business-policy correctness for every production backend endpoint.
