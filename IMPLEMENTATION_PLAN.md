# BUCK5 Premiere UXP implementation plan

Date: 2026-09-12  
Status: Connection and Open/Save drivers implemented and verified in native Premiere 26.5; production click-through acceptance remains.  
Current priority: Publisher sequence/context preview and test export. The user confirmed New/Open/Save workfiles work end to end.

## Current delivery scope

**Production publish update (2026-12-07):** The Publisher has a Rehearsal / Publish to Aquarium choice. Publish waits for the Media Encoder renders, registers MOV, MP4 and OTIO as PublishFiles grouped `<creative>_<edit>_<task>`, creates a Task Version with MP4/OTIO uploads (skipped while the daemon has no Version route), and saves the next workfile version. A recovery record prevents duplicate registrations on retry. Desktop comments, Overwrite and an "Open render folder" action are supported. Native acceptance and filetype names are pending. Next: Open/Save Edit parity (blocked on the server `edits_work_task` template), then Load into the selected bin. See [PUBLISHER.md](docs/PUBLISHER.md#production-publish--2026-12-07).

**Batch rehearsal update (2026-09-14):** The user accepted the single-sequence rehearsal. Added multi-sequence selection, separate Desktop Publisher groups, one source save per Publish attempt and isolated per-sequence export/retry state. Shared preset/root/output folder and Full sequence apply across the batch. Existing Desktop failure handling stops later exports; already submitted AME jobs are retained. Native batch acceptance is pending. See [multiple-sequence rehearsal](docs/PUBLISHER_REHEARSAL.md#multiple-sequences).

**Premiere rehearsal update (2026-09-14):** Added a separate local test mode to the real Desktop Publisher, with independent selection/capability, media/proxy-path, and preset/destination validations followed by local OTIO export and MOV submission to Media Encoder. Aquarium creation/upload steps explicitly return skipped. The mode needs no Shot/Edit context, preserves bridge phase context and blocks duplicate/uncertain queue retries within a window. Native capability/media reads and real Desktop startup have passed; native Validate/OTIO/AME acceptance remains with the artist. See [PUBLISHER_REHEARSAL.md](docs/PUBLISHER_REHEARSAL.md).

**Edit context update (2026-09-14):** Premiere editing will use Aquarium's distinct `Edit` type and `Project → Group "Edits" → Edit → Task → Version → Media (.mp4)` hierarchy. List Edits through the existing advanced traversal operation using the user-supplied query; create Edits by append under the resolved Edits Group once the exact append payload is supplied. Open/Save and Publisher need Edit-aware browsing, ancestry validation, and shared local `work`, `render`, and `publish` templates. Current runtime still uses Shot context. The relationship between Aquarium MP4 Media and the planned MOV/OTIO outputs, plus Version/Media creation and OTIO upload, remains to be established. See [PUBLISHER.md](docs/PUBLISHER.md#aquarium-edit-context--confirmed-2026-09-14) for the detailed contract.

**Publishing contract update:** The user accepted the video test export and specified this per-sequence order: (1) validate that all sequence dependencies are inside the production's server folder, (2) create the Aquarium publish file, (3) export a same-basename `.otio` beside the video and upload it to Aquarium, (4) submit the video export to Media Encoder. OTIO upload and publish metadata/version-path contracts remain to be confirmed. This supersedes earlier provisional snapshot/registration-after-render suggestions. See the required workflow in [PUBLISHER.md](docs/PUBLISHER.md); the production workflow is not implemented yet.

**Publisher update (2026-09-13):** Implemented sequence inspection/selection, automatic and manual Shot/task context, `.epr` preset and full/In-Out settings, an immediate test-export command, and a real Desktop Publisher preview driver. Native metadata/context/preset queries and Desktop startup passed; a rendered-video acceptance test remains with the user. Registration and project snapshots remain disabled. [PUBLISHER.md](docs/PUBLISHER.md) records current behavior and limitations.

**Open/Save update:** The panel now launches Desktop OpenDialog/SaveDialog with real production context, `Shot → ae_shot_workfile`, and `.prproj` files. The recipe retains its `ae/work` directory. Native drivers implement open, save, Save As, blank/template creation, and nested Open → New → Save launch. Persistent folder access, collision checks, project binding, and mutation serialization are in place. [WORKFILES.md](docs/WORKFILES.md) records usage, successful native temporary-project tests, and the remaining Desktop timeout/toast issues. The user has now confirmed New, Open, and Save end to end. Publisher is proceeding as described above.

The preceding connection milestone was to establish a working Premiere panel connected to BUCK5 Desktop before jointly defining Premiere publishing and export-manager behavior. Connection work is now implemented in this repository; [CONNECTION_VALIDATION.md](docs/CONNECTION_VALIDATION.md) records native evidence, reproducible checks, and the remaining setup/distribution limitations.

Delivered: local endpoint settings and macOS discovery helper, authenticated API access, shared bridge-package integration, launcher detection, dedicated-room messaging, reconnect/disposal, native status UI, and `@buck5/uxp-client` with all 149 operations. Native local-fixture checks exercised all operations, including JSON and multipart, without mutating production data.

The workflow sections below describe the broader design; the Open/Save delivery update above and linked report take precedence for current implementation status. A controlled sequence export, project saving policy, tool-item collection, and publish registration are explicitly outside the connection milestone and await the publishing/export-manager discussion. Automatic endpoint handoff after Desktop restarts is not implemented; the current documented workflow is to regenerate and import the connection file.

## Objective

Build a Bun, Vite, SolidJS, and TypeScript UXP panel for Premiere that connects to BUCK5 through `@buck5/bridge` and a new UXP-compatible API client. Preserve the compact BUCK panel styling already established in this project.

Reuse BUCK5 Desktop's existing tool windows. The panel provides connection status, Aquarium context, tool launch controls, and Premiere-side drivers. Publisher, Open Dialog, Save Dialog, Exports Manager, and Breakdown continue running in Desktop.

This document distinguishes **observed behavior** in the inspected repositories from **proposed implementation** and **unresolved decisions**. Native connection tests are recorded in the linked validation report. Exports and publishing have not been implemented or tested in Premiere.

## Evidence and scope

Inspected sources:

- BUCK5 packages: `/Users/b.rohel/Documents/Dev/buck5/packages`
- Archived Adobe integration: `/Users/b.rohel/Documents/Dev/buck5/javascript/lib/adobe-cep`
- Current panel: `/Users/b.rohel/Documents/Dev/buck5-uxp-panel`
- API definition: `/Users/b.rohel/Downloads/openapi (3).json`
- OpenAPI SHA-256: `c1b36da1f59953537ceb447b5b0cf23c3ca28646296faafffc9c90210a0fbfdf`

The supplied OpenAPI contains 86 paths, 149 operations, and 97 component schemas. There are 49 JSON request bodies and one multipart request body, for thumbnail upload. The existing generated client also exports 149 operations. The operation-name inventory aligns after generator normalization, including `GetDeadline-Repositories` → `getDeadlineRepositories`. This is not proof of complete schema or behavioral parity.

The archived Adobe integration contains compiled output for an After Effects Open/Save integration, with `evalES`, environment-based context, and `.aep` settings. No Publisher driver was found there. It is a protocol reference, not a production Premiere Publisher implementation.

The current Publisher package supplies orchestration and a mock driver. Actual rendering, file placement, and publish registration must be implemented by a DCC driver. The backend API and production DCC integrations are identified by BUCK5's README as separate repositories; their detailed publishing policies were not established by this inspection.

## Architecture and ownership

Two communication paths have different responsibilities:

| Path | Responsibility |
| --- | --- |
| UXP ↔ desktop WebSocket bridge ↔ tool window | Launch tools, request host information, invoke DCC operations, return results |
| UXP → desktop HTTP proxy → BUCK5 API | Fetch Aquarium/pipeline data, resolve templates, register publish records |
| Desktop tool → desktop HTTP proxy → BUCK5 API | Existing tool browsing, permissions, and pipeline queries |
| UXP ↔ Premiere/Media Encoder | Project operations, sequence discovery, exports, and host events |

```mermaid
flowchart LR
    U["Premiere UXP panel\nTool drivers + API client"]
    B["Desktop WebSocket bridge"]
    T["Desktop tool windows\nPublisher / Open / Save / Exports / Breakdown"]
    P["Desktop HTTP proxy\nAuthentication and platform headers"]
    A["BUCK5 API\nAquarium and pipeline services"]
    D["Premiere / Media Encoder"]
    U <-->|Commands and results| B
    B <-->|Commands and results| T
    U -->|REST| P
    T -->|REST| P
    P --> A
    U <-->|Native UXP APIs| D
```

The desktop proxy already injects `Authorization`, `X-BUCK-TOKEN`, user, OS, and version headers. The panel should use this authenticated route. Do not introduce a second Aquarium login implementation or persist desktop access tokens in the panel.

Proposed package responsibilities:

| Location | Work |
| --- | --- |
| `buck5-uxp-panel` | Connection lifecycle, panel UI, Premiere host services, tool drivers, publish execution and recovery |
| BUCK5 `packages/buck5-uxp-client` | New `@buck5/uxp-client`: generated API surface and UXP-compatible transport |
| BUCK5 `packages/buck5-bridge` | Reuse protocol and low-level helpers; harden lifecycle/request handling and expose a headless entry if necessary |
| BUCK5 `packages/buck5-client-api` | Client injection or narrowly scoped UXP wrappers for useful convenience methods |
| BUCK5 Desktop/tool packages | Discovery handoff and targeted Publisher error/retry improvements |

Use BUCK5 workspace dependencies inside its monorepo. Choose an explicit local-link or published-package workflow for the separate panel repository. Do not leave machine-specific absolute dependency paths in a distributable starter.

Do not import desktop tool components into UXP. They depend on Tauri, browser DOM rendering, and desktop UI behavior. The existing `Bridge` component is also compiled for the standard Solid DOM renderer; prefer a tested headless bridge entry and manage its lifecycle through the UXP panel.

## Publisher: current end-to-end behavior

The desktop Publisher owns the artist-facing workflow and phase scheduling. The Premiere driver owns the host operations requested by that workflow. The bridge carries requests and results; the HTTP proxy carries API calls.

```mermaid
sequenceDiagram
    actor Artist
    participant UXP as Premiere UXP driver
    participant Bridge as Desktop bridge
    participant Desktop as Desktop tool launcher
    participant Publisher as Desktop Publisher
    participant API as Desktop HTTP proxy / BUCK5 API
    Artist->>UXP: Open Publisher
    UXP->>Bridge: launch_tool in _tools_host (Publisher, unique app_id, args)
    Bridge->>Desktop: Forward launch_tool
    Desktop->>Publisher: Open window labelled app_id
    Note over UXP,Publisher: Driver and Publisher join the dedicated app_id room
    Publisher->>Bridge: context_request / configuration_request
    Bridge->>UXP: Request host context and configuration
    UXP-->>Bridge: Tool-specific responses
    Bridge-->>Publisher: Forward responses
    opt Workfile has a path
        Publisher->>API: Resolve workfile template context
        API-->>Publisher: Pipeline context
    end
    Publisher->>Bridge: publish_items_request
    Bridge->>UXP: Collect publishable items
    UXP-->>Bridge: Item tree
    Bridge-->>Publisher: publish_items_response
    Artist->>Publisher: Review items, enter comment, Publish
    Publisher->>Bridge: Filename / saved-state checks; save if needed
    Bridge->>UXP: Perform checks and requested save
    UXP-->>Bridge: Boolean results
    Bridge-->>Publisher: Forward results
    loop Each eligible item in each execution phase
        Publisher->>Bridge: publish_request (item, phase, context)
        Bridge->>UXP: Execute phase
        Note over UXP,API: Host work and API calls depend on the agreed publishing recipe
        UXP-->>Bridge: Result status, message, replacement context
        Bridge-->>Publisher: publish_response
    end
    Publisher-->>Artist: Completion or reported failure
```

This diagram describes the existing tool protocol and the proposed location of the Premiere driver. It does not imply that a production Premiere publishing recipe already exists.

### 1. Launch and room creation

Desktop listens for `launch_tool` messages in `_tools_host`. The launch payload contains `app_name`, `app_id`, and `args`. For Publisher, the tool name is `Publisher`. `app_id` becomes the desktop window label and dedicated bridge room.

The DCC driver and tool window join that same room. The handshake sends a client name and room. Ordinary rooms default to two peers; the server sends `ROOM_READY` when their peer limit is reached.

The launcher room is different: Desktop resizes `_tools_host` to 64 peers and uses raw socket messages. Do not wait for that room to reach 64 peers before launching a tool. Distinguish an open launcher socket from a ready two-peer tool room.

For the new panel, generate unique tool-session identifiers and distinct peer names. Bind the session to the intended Premiere instance/project. Do not copy the archived fixed `<Tool>-aftereffects` room names.

### 2. Host context and configuration

`ToolBase` requests `context`. Expected fields include `host`, `full_path`, `project`, and `project_id`.

`project` and `project_id` represent BUCK/Aquarium production context. They must not be filled with a `.prproj` display name and Premiere GUID. Keep pipeline identifiers and host identifiers distinct.

Publisher also requests `configuration` for its title and description. Feature flags exist in the type, but applying them is currently TODO.

### 3. Workfile resolution and item collection

When `full_path` is present, the desktop resolves it through the template API, trims the resulting context, and stores it as `workfileContext`. It then requests `publish_items`, passing host context to the DCC.

Premiere must return the item tree. Each item defines an ID, title, label, description, active/hidden/root flags, children, phases, optional actions, and phase labels. Hidden does not mean disabled. Disabling a parent excludes its descendants.

IDs must remain stable across UI refreshes. Avoid sequence names as sole identifiers. Freeze or validate the source selection when execution begins so switching projects or active sequences cannot redirect a running publish.

### 4. Artist review and preflight

The desktop checks project write permissions, displays publishable items, accepts a comment, and exposes overwrite/farm options.

- **Run Check:** requests `has_filename`, then runs validation only.
- **Publish:** confirms automatic saving, requests `has_filename` and `is_saved`, and calls `save_file` if needed before starting execution.
- **Item actions:** requests `run_action` with an item ID and action ID.

Publisher's filename/save checks expect `{ value: boolean }`. Thumbnail state exists, but its user-facing attachment UI is commented out. Farm submission is not implemented by merely passing the farm flag.

### 5. Phase execution

The desktop loops through `setup → validating → publishing → finalizing → cleanup`. For each enabled item participating in a phase, it requests `publish` with `item`, `phase`, and accumulated `context`.

The driver returns updated `context` plus a result containing `status` (`success`, `failed`, or `skipped`) and `message`.

**The response context replaces the accumulated context.** Drivers must preserve existing fields when adding output paths, record IDs, or other results. Namespaced state should prevent collisions between publish handlers. Only JSON-serializable values cross the bridge; native Premiere objects remain in the driver.

Validation-only runs do not execute setup first. Validators must obtain their required context independently or through a shared, non-destructive resolver.

### 6. Failure, retry, and completion

A reported failure skips subsequent publishing/finalizing work. Setup, validation, and cleanup remain eligible. Cleanup processes the selected items in reverse order.

Current Retry saves and reruns the execution sequence, rather than resuming at the failed item. The retry path does not inspect the returned save boolean. A successful run switches to the completion view.

The current skip/cleanup behavior assumes structured results arrive. A transport exception can escape the executor without reaching cleanup. This must be addressed before production use.

## Proposed Premiere publishing workflow

**Provisional first milestone:** active-sequence review export plus a saved project snapshot. This is a recommendation awaiting the user's workflow decision, not an approved publishing specification.

| Phase | Proposed responsibilities |
| --- | --- |
| Setup | Bind project/sequence; resolve task, template, preset, paths, version policy; record run identity and state needing restoration |
| Validating | Check production context, write permission, source media, destination access, preset, output collisions, and required metadata |
| Publishing | Produce project snapshot and sequence export; wait for real completion; verify expected files |
| Finalizing | Register verified outputs with BUCK5 and retain record IDs; attach supported metadata |
| Cleanup | Restore temporary state and remove only temporary files owned by the run |

The API's `POST /tasks/{task_id}/publishfiles` operation takes JSON metadata: `name`, `filepath`, `filetype`, `extension`, `version`, and optional `software_id` and `comment`. It does not accept the movie as a binary upload. Exporting a file and registering its record are separate operations.

Do not assume that record creation copies media, allocates a version transactionally, uploads review media, or performs other backend processing. Confirm those policies with the backend or an existing production DCC publisher before implementing finalization.

Specific design requirements:

- Resolve real production templates, publish types, task relationships, and presets; do not invent them.
- Treat “export submitted” and “export completed” as different states. Correlate completion/error/cancellation events to the correct output.
- Verify output existence and completeness before registration. File existence alone may not mean an encoder finished writing.
- Determine snapshot semantics explicitly. Saving under another path must not accidentally leave the artist working in the publish location.
- Record successful outputs and API record IDs for retry reconciliation. Do not blindly retry a write whose outcome is unknown.
- Establish version collision behavior. Directory scanning alone is not an atomic reservation across multiple artists.
- Revalidate source project/sequence identity before host mutations and record registration.
- Decide how source edits during asynchronous rendering are handled; do not hold a Premiere project lock while awaiting network or render completion.
- Include a recovery journal for production runs. An in-memory phase list cannot recover after a panel or desktop restart.
- Keep automatic cleanup limited to owned temporary assets. Do not delete verified outputs merely because a later registration step failed.
- Gate farm and thumbnail features until their complete workflows exist.

## Connection discovery and compatibility gates

Observed: Desktop allocates dynamic API and bridge ports. Its software launcher provides `BUCK5_DAEMON_HOST` and `BUCK5_BRIDGE_URL`. The archived CEP integration uses an older environment/port-arithmetic approach.

Proposed approach:

1. Prove HTTP and WebSocket access from real Premiere UXP with explicit manifest permissions.
2. Use actual API and bridge addresses, not a fixed port or “API port + 1”.
3. During development, allow explicit connection configuration.
4. Select a production desktop-to-UXP handoff, such as a desktop-written connection descriptor or a small discovery interface, after verifying UXP access and desktop launch constraints.
5. Revalidate connection information after desktop restarts. Do not assume UXP can read inherited environment variables through the former ExtendScript mechanism.
6. Distinguish desktop discovery, authenticated API access, launcher availability, and dedicated tool-room readiness in state and diagnostics.

Adobe's Premiere networking guide warns about HTTP restrictions on macOS. BUCK5 currently uses a plain-HTTP loopback proxy. Test the actual loopback behavior in the supported Premiere builds; do not assume it works or assume the general warning conclusively rules out localhost. If blocked, Desktop needs a supported secure transport. Replacing the client library does not resolve a host transport restriction.

Verify dynamic-port domain permissions and local filesystem permissions. A proposed descriptor must contain connection metadata rather than durable Aquarium credentials. Validate its source and endpoint format before using it.

The bridge is a command boundary into Premiere: validate incoming payloads, whitelist implemented operations, and reject malformed or stale requests. Use session-scoped identities and avoid arbitrary code evaluation.

## Bridge reliability plan

| Observed behavior | Proposed response |
| --- | --- |
| Callback map keyed by message name; no request IDs | Serialize same-kind requests per room initially; negotiate correlation IDs before adding concurrent requests |
| Response listener registered after sending | Register the listener before transmission |
| Async handler rejection does not send a failure response | Catch handler failures and return the tool-specific failure contract |
| Room readiness has a 30-second wait; response timeout is normally five seconds | Separate connection, short RPC, and long-operation deadlines |
| Publisher disables several response timeouts | Reject pending calls on disconnect and give long operations explicit lifecycle handling |
| Executor has no comprehensive recovery/finally path | Handle transport failures and run local cleanup even if no response reaches Desktop |
| Retry reruns work and ignores save boolean | Confirm save success; reconcile completed steps and uncertain side effects |
| `target_peer` routes by peer name and is echoed in responses | Test request/reply routing explicitly before relying on targeted RPC; dedicated two-peer rooms can use broadcast initially |

Maintain compatibility with existing DCCs. Prefer targeted shared-library fixes, with a negotiated/versioned protocol for changes to envelopes, progress, cancellation, or resumption. Do not silently change the meaning of existing messages.

Use bounded reconnect backoff and dispose sockets, event handlers, timers, and pending requests on teardown. Reconnection must not automatically replay publishing mutations.

## `@buck5/uxp-client` parity plan

Generate the API surface from a pinned OpenAPI snapshot and use a small UXP-compatible transport. Do not hand-maintain 149 endpoint wrappers.

The current client constructs browser-style `Request` and `Headers` objects and includes body/SSE helpers using browser APIs. Audit and probe those assumptions against UXP. Preserve endpoint behavior while replacing unsupported runtime dependencies, rather than installing broad global polyfills without evidence.

| Area | Parity requirement |
| --- | --- |
| Operations | All normalized function names, HTTP methods, and paths |
| Models | Required/optional fields, nullability, unions, enums, responses, and errors |
| Options | Compatible `path`, `query`, `body`, `headers`, per-call client, and supported overrides |
| Serialization | Path escaping, repeated array parameters, object query serialization, omitted/null values, and JSON bodies |
| Results | Compatible data/error behavior and useful request/response metadata |
| Errors | Default `throwOnError: true`, nonthrowing calls, HTTP errors, and network failures |
| Configuration | Base URL, headers, client instances, and documented interceptor behavior |
| Uploads | Multipart thumbnail operation using a verified UXP binary/file representation |

Endpoint/model parity does not automatically imply full browser object identity or arbitrary streaming parity. Explicitly document transport-specific request/response shapes and unsupported options. No SSE endpoint is declared in the supplied OpenAPI; unused generated SSE machinery should not block core endpoint support or be falsely advertised as supported.

Implementation sequence:

1. Pin the API input and generator version; keep a schema hash and operation inventory.
2. Compare the complete supplied schema against the existing generated types before declaring them interchangeable.
3. Generate operations and types from the same input for both client targets where practical.
4. Implement UXP transport and serializers without Node, Tauri, or DOM-renderer dependencies.
5. Preserve current behavior beyond OpenAPI, including successful empty-body handling.
6. Add request-fixture comparisons against the original client, without issuing mutation requests to production.
7. Test representative actual UXP calls and the multipart upload against an agreed test environment.
8. Document any deliberate compatibility differences; close them or explicitly scope them before claiming parity.

Useful initial integration endpoints include status/profile, organizations, projects, tasks, permissions, templates, publish-file creation/query, and thumbnails. The generated surface should cover all operations even while runtime integration testing proceeds by workflow.

`@buck5/client-api` imports `@buck5/client` directly. Reusing its wrappers unchanged could reintroduce the incompatible transport. Prefer dependency injection for suitable helpers or thin UXP wrappers, with tests for identical behavior. Keep pipeline policy out of the generated client.

## Tool driver contracts

### Shared Premiere services

Provide reusable services for project identity, pipeline context, save/open/create, sequence discovery, export tracking, filesystem access, and collection persistence. Tool-specific handlers translate those services into each tool's wire contract.

Do not assume a reliable dirty-state API exists on every supported Premiere version. Verify it. If unavailable, design an explicit save strategy rather than equating “has a path” with “has no unsaved changes”.

### Open Dialog

Required messages: `context`, `settings`, `is_file_saved`, `save_file`, `open_file`, and `launch_app`.

Desktop already provides browsing and template-related UI. Premiere supplies `.prproj` support and actual production template mappings, handles unsaved work, and opens the selected project. `launch_app` allows the tool to request the New/Save workflow. A cancelled or failed save must not result in opening another project.

### Save Dialog

Required messages: `context`, `settings`, `save_file`, and `create_file`.

Desktop formats the destination and handles its version-selection UI. Premiere performs the actual save/create and verifies the result. Respect `target_path`, `overwrite`, and template/new-file semantics.

Publisher's `save_file` expects `{ value: boolean }`; Save Dialog expects `{ status: 'success' | 'failed' }`. Keep handlers scoped to their tool room rather than sharing one globally ambiguous callback.

### Exports Manager

Required or capability-negotiated messages include `export-items`, `create-collection`, `rename-collection`, `remove-collection`, `add-selection`, `remove-selection`, `select-content`, `suggestions`, `use-suggestion`, `list-options`, `global-options`, `collection-options`, and `update-option`.

The desktop tool manages export collections; it does not itself render them. Define their Premiere meaning before implementation: sequences, ranges, selected timeline items, or another production concept. Publisher must consume the same persistent collection model.

Evaluate project metadata versus a versioned sidecar for persistence. Cover rename, Save As, project duplication, missing sequences, and schema migration. Use stable IDs. Advertise only implemented capabilities. Verify the desktop `exportManager:changed` refresh behavior and its session scope when multiple tools/projects are open.

### Breakdown

Messages: `breakdown-items`, `breakdown-item-types`, `update-items`, `insert-items`, and `remove-items`.

Premiere enumerates dependencies with stable IDs and paths; Desktop resolves published versions and presents update choices. The driver performs supported import/relink/remove operations.

Start with ordinary imported media. Explicitly evaluate image sequences, proxies, multicam, nested sequences, and shared project items before enabling them. Premiere documents media-path replacement as non-undoable: prevalidate destinations and retain original mappings for recovery. Do not promise transaction rollback for operations that do not support it.

## Delivery milestones

The connection portions of milestones 1 and 2 are delivered as noted below. Remaining host/tool milestones are planned; they are not prerequisites for the current connection-only delivery.

### Milestone 1 — Connectivity and host capability proof

- [x] Verify HTTP/WebSocket permissions and loopback behavior in native Premiere 26.5; test other versions before advertising support.
- [x] Establish macOS development discovery, saved endpoint configuration, and authenticated status/profile access.
- [x] Join launcher and dedicated rooms; confirm real request/response exchange.
- [ ] Verify save policy, deeper project identity, media filesystem access, and export events when defining the Premiere workflows. Private connection-settings storage and current project/sequence reads already work.
- [ ] Choose the minimum supported Premiere version from the tested capability matrix.

Connection exit criterion met: a real Premiere panel reaches BUCK5, verifies API authentication and launcher presence, and completes a dedicated-room round-trip. A controlled export remains a gate for the future publishing implementation.

### Milestone 2 — Shared contracts and UXP API client

- [x] Generate all endpoint/type definitions from the pinned schema.
- [x] Implement the UXP transport and document compatibility boundaries.
- [x] Compare every operation against the original client and run all 149 operations against a native local fixture.
- [ ] Add connection, pipeline context, and shared host-service boundaries.
- [ ] Make needed bridge lifecycle fixes without breaking existing drivers.

Exit criterion: all 149 operations are accounted for; serialization/error/configuration behavior has explicit coverage; required Publisher API calls work in UXP.

### Milestone 3 — Desktop Publisher integration

- [ ] Launch the real desktop Publisher with a unique tool room.
- [ ] Implement context, configuration, item discovery, save checks, and item actions.
- [ ] Build phase dispatch and a stable run/item registry.
- [ ] Run validation only against the selected real Premiere workflow.
- [ ] Handle malformed requests, stale context, and disconnects with visible failures.

Exit criterion: Desktop Publisher shows real Premiere items and completes meaningful validation without mock drivers.

### Milestone 4 — First production publish

- [ ] Confirm output recipe, templates, presets, task mapping, and version policy.
- [ ] Produce and verify files, then register them through BUCK5.
- [ ] Preserve comments and record IDs.
- [ ] Handle partial success, uncertain API outcomes, retries, and cleanup.
- [ ] Implement recovery records and narrowly scoped desktop executor improvements.
- [ ] Validate the result with a designated test production/context before rollout.

Exit criterion: one complete selected workflow publishes correctly, and retry cannot silently duplicate its successful outputs. Any unproven backend idempotency/version reservation remains a release blocker for workflows depending on it.

### Milestone 5 — Workfiles and export collections

- [ ] Integrate Open/Save/New with actual pipeline templates and overwrite rules.
- [ ] Implement collection persistence and capability negotiation.
- [ ] Feed collections into Publisher without duplicating export policy.
- [ ] Test reopen, rename, Save As, multiple sequences, and missing references.

Exit criterion: workfile operations are reliable and persisted collections produce the expected Publisher item tree. Minimal shared save services are already delivered earlier for Publisher; this milestone adds the full dialogs.

### Milestone 6 — Breakdown and production hardening

- [ ] Add dependency discovery, version comparison, and supported relinking/import/removal.
- [ ] Verify multi-session isolation and cross-tool refresh behavior.
- [ ] Complete the client parity matrix, packaging, setup documentation, and recovery diagnostics.
- [ ] Validate restart recovery and realistic host/storage failures.

Exit criterion: the integrated workflow survives the agreed failure matrix in real Premiere and has a documented support boundary.

## Acceptance and failure tests

Use mocks for repeatable protocol/client tests, and real Premiere for host behavior. Never treat browser preview success as evidence of UXP compatibility.

| Scenario | Required outcome |
| --- | --- |
| Desktop absent or restarted | Clear disconnected state; rediscovery; no automatic replay of mutations |
| Authentication expired | Explain that Desktop login is required; no false success |
| Missing project/task context | Actionable failure before publishing; no sandbox fallback IDs |
| Project/sequence changes during a tool session | Detect stale binding; never publish a different active sequence accidentally |
| Cancelled or failed save | Do not continue with publish/open/create operations |
| Missing media/preset or disconnected storage | Fail validation or export explicitly |
| Export queued but unfinished | Do not register a completed publish |
| Render failure or cancellation | Report failure/cancellation and perform owned cleanup |
| Render succeeds but registration fails | Preserve verified output and support registration reconciliation |
| API response lost after a write | Reconcile unknown outcome before retry; avoid duplicate records |
| Duplicate or concurrent bridge requests | Serialize or correlate deterministically; never silently replace pending listeners |
| Panel closes or peer disconnects mid-run | Reject pending requests; preserve recoverable state; do not promise host cancellation unless verified |
| Two Premiere sessions/tool windows | Context, messages, and outputs remain isolated |
| Filename with spaces, Unicode, or platform-specific separators | Correct URLs, JSON, filesystem paths, and template behavior |
| Breakdown relink failure | Preserve source mappings and report partial outcomes honestly |

## Decisions required before implementation of affected features

1. **First publish output:** active-sequence review export plus project snapshot, project-only, or multiple sequence/shot exports. The first option is provisional.
2. **Production recipe:** real preset files, template keys, publish file types, version/overwrite rules, and Aquarium task mapping.
3. **Connection handoff:** how Desktop exposes dynamic endpoints to UXP, including Premiere launched outside Desktop.
4. **Host support:** minimum Premiere version, macOS/Windows coverage, and immediate versus queued export support.
5. **Snapshot semantics:** whether publishing retains the current working project path and how its publish copy is produced.
6. **Collection persistence:** project metadata or sidecar, with Save As/duplication policy.
7. **Backend guarantees:** version reservation, duplicate prevention, record creation side effects, and recovery after uncertain writes.
8. **Extended features:** thumbnails, review-media processing, farm submission, and initial Breakdown media types.

These decisions do not prevent documenting or preparing the architecture. They must be resolved before their corresponding production behaviors are implemented or advertised.

## Source references

Paths below are relative to `/Users/b.rohel/Documents/Dev/buck5` unless otherwise stated. Line numbers refer to the inspected version and may move.

| Source | Evidence |
| --- | --- |
| `packages/buck5-desktop/src/routes/tools/components/ToolsHost.tsx:15` | Launcher room resizing, query, and `launch_tool` handling |
| `packages/buck5-desktop/src/shared/libs/tools.ts:21` | Tool window creation and startup payload |
| `packages/buck5-desktop/src/routes/projects/utils/software.ts:89` | Actual API/bridge addresses passed to launched software |
| `packages/buck5-desktop/src-tauri/tauri-plugin-reverse-proxy/src/desktop.rs:30` | Auth/platform headers and dynamic loopback proxy |
| `packages/buck5-desktop/src-tauri/tauri-plugin-bridge/b5_bridge/src/room.rs` | Default two-peer rooms |
| `packages/buck5-desktop/src-tauri/tauri-plugin-bridge/b5_bridge/src/lib.rs` | Handshake, readiness, message routing, and server lifecycle |
| `packages/buck5-tools-sdk/src/components/ToolBase.tsx:90` | Tool context handshake and room binding |
| `packages/buck5-tools-publisher/src/index.tsx:42` | Configuration request and feature TODO |
| `packages/buck5-tools-publisher/src/components/PublisherApp.tsx:72` | Workfile resolution and item collection |
| `packages/buck5-tools-publisher/src/components/PublisherOverview.tsx:554` | Filename/save checks and publish preflight |
| `packages/buck5-tools-publisher/src/components/PublisherExecutor.tsx:272` | Phase orchestration, context replacement, failure and retry behavior |
| `packages/buck5-tools-publisher/src/types` | Publisher request/result/item contracts |
| `packages/buck5-bridge/src/lib/websocket-bridge.ts:266` | Request listeners, timeouts, and callback behavior |
| `packages/buck5-client/openapi-ts.config.ts` | Current generation setup |
| `packages/buck5-client/src/buck-client/client/client.gen.ts:27` | Existing transport and result behavior |
| `packages/buck5-tools-{opendialog,savedialog,exportsmanager,breakdown}/src` | Remaining tool requests, payload types, and desktop behavior |
| `javascript/lib/adobe-cep/dist/static/js/client/index.81db36a4.js` | Archived compiled After Effects Open/Save driver |

Adobe references consulted:

- [Premiere networking and permissions](https://developer.adobe.com/premiere-pro/uxp/resources/recipes/network/)
- [EncoderManager and export lifecycle](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/encodermanager)
- [Project operations](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/project)
- [ClipProjectItem and relinking](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/clipprojectitem)

Recheck host documentation and native behavior when implementation begins, particularly version-dependent methods and transport restrictions.
