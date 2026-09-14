# Connection validation

Date: 2026-09-12. Native host: Premiere Pro 26.5.0 on macOS. UDT's existing developer service provided plugin loading and debugger access; no project save/export/publish operation was performed.

## Verified

| Requirement | Evidence |
| --- | --- |
| Native panel loads | UDT validated and loaded `dist/manifest.json` in Premiere; native document contained the actual Premiere project and sequence |
| Actual BUCK5 API access | Native status/profile requests completed through the running Desktop's authenticated local proxy |
| Actual bridge package | Panel imports the unchanged `@buck5/bridge` 0.13.3 headless source snapshot; native WebSocket identity handshake completed |
| Tool launcher available | Query in `_tools_host` returned the real `buck5` peer; no wait for the 64-peer room to become full |
| Dedicated room messaging | Two unique peers joined a fresh room; a nonce made a complete request/response round-trip through Desktop's bridge |
| Persistence and reopen | Saved endpoints through UXP's private data folder, unloaded/reloaded the plugin, and read the actual panel's connected state, three successful checks, signed-in profile, and empty error list |
| API endpoint/model parity | 149 recorded request comparisons and 810 generated type declarations matched the original client; no production mutations |
| Native transport coverage | Native local-fixture run: 149 operations, 49 JSON bodies, one binary multipart body; nonthrowing HTTP 401 and empty-success JSON checks passed |
| Restrictive networking | `localhost` HTTP/WebSocket domains work across distinct dynamic ports; `all` is unnecessary. Imported IP loopback addresses are normalized |
| Repeatable build/tests | `bun run check` covers emitted-panel lifecycle, bridge request races/disposal/timeouts, endpoint validation, API inventory, serializers, interceptors, errors and multipart |

The local fixture is identified by a per-run marker before any synthetic API operation is sent. It is separate from Desktop and Aquarium. Test mutations are never issued to production.

## Repeat native verification

1. Run `bun run build`, then `bun run build:diagnostics`. Load/reload the plugin in UDT and open its debugger.
2. Use `require('./connection-check.js').verifyDesktop({apiUrl: 'http://localhost:API_PORT', bridgeUrl: 'ws://localhost:BRIDGE_PORT'}).then(console.log, console.error)` with the actual Desktop addresses.
3. For API transport coverage, start `bun run test:native-fixture`. It writes `.local/transport-target.json` with an ephemeral address and fixture ID. Invoke `require('./connection-check.js').verifyClientTransport(baseUrl, fixtureId).then(console.log, console.error)` in the native debugger using those values.
4. Expect `{operations:149,httpErrors:true,emptyJson:true}`. The receiver writes `.local/transport-result.json`; expect 149 requests, 49 JSON bodies, and one multipart body. Stop the fixture with Ctrl+C.

The optional diagnostics bundle is removed by the next normal build and is not included in a normal packaged release.

## Scope and remaining work

The delivered connection milestone includes saved/manual endpoint configuration, macOS endpoint discovery, authenticated API access, real bridge sessions, bounded reconnect, UI status, native diagnostics, and the generated UXP API client. Publishing recipes and export-collection semantics remain for the next joint design discussion. The panel does not yet launch production tool workflows or perform host mutations.

Desktop's ports change on restart. Re-run the discovery helper and import the new endpoint file. A production automatic handoff requires a Desktop change; no such change has been made to the separate BUCK5 repository. This is an explicit setup limitation, not a claimed automatic-discovery feature.

The manifest permits Premiere 25.6+, but native verification here covers 26.5 only. Other host builds, Windows, clean CCX installation, and comprehensive dock/resize/theme checks remain distribution validation. The compiled panel's controls are exercised in automated DOM tests; this run did not use UI automation to click the native import/verify buttons.
