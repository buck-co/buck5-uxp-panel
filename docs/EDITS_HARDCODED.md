# Publisher — bulk Edit hierarchy and persistent sequence mapping

Status: implemented in the repository on 2026-10-03, with native Premiere and deployed Aquarium/template acceptance still pending. Sections 1–12 retain the reviewed design and pre-implementation inventory; the implementation record below describes the resulting code.

## Current scope — local destinations

Publisher resolves render destinations locally from the mounted project root and selected Group/Edit/Task names. It does not call `/templates/format` or require deployed Edit templates. The layout is `{projectRoot}/Production/edits/{editGroup}/{edit}/{task}/ppro/render/{edit}_{task}_v###/{edit}_{task}_v###.{ext}`. Disk and Aquarium version checks remain active; destination inspection creates no folders. Server-template rollout requirements below are future integration notes, not current publishing prerequisites.

## Current scope — export range

The Range button group defaults to **Full Sequence**. **In and out** applies each captured sequence’s In/Out range to both MOV and MP4 exports. The native queue receives `exportFull: false`; existing timing validation rejects empty/invalid ranges and changed timing before export. OTIO remains the full timeline because native OTIO export has no range argument; the panel explains this when In/Out is selected. Refresh selected sequences after adjusting In/Out points.

## Current scope — optional queue start

The unchecked-by-default **Start render queue in Media Encoder** checkbox is captured when launching the Desktop rehearsal. When enabled, Publisher calls `startBatchEncode()` once after all selected sequences' MOV and configured MP4 submissions are accepted. It starts the entire AME queue, including other waiting jobs. Premiere 26.3 or newer is required. A failed start leaves submitted jobs intact and reports that the queue should be started manually; repeated Desktop steps do not restart it.

## Current scope — AME completion events

Publisher subscribes to `EncoderManager.EVENT_RENDER_COMPLETE` while mounted and logs each event to the console. It matches canonical output paths against its own submitted renders and displays a completion message per MOV/MP4. Queue acceptance alone is not completion. Listener registration precedes submission, and the listener and pending tracking are cleared when Publisher unmounts. Jobs completed while the panel is closed are not recovered. Aquarium uploads remain disabled; this event does not mark Desktop publishing steps complete or verify file contents.

## Current scope — Project panel selection

On open and **Refresh selected sequences**, Publisher reads Premiere's Project panel selection with `ProjectUtils.getSelection(project).getItems()` and matches project-item IDs to sequences. Clips and bins are ignored; an empty selection loads no sequences. The Find field and checkbox sequence picker have been removed. Assignment rows remain for the loaded sequences. Changing selection in Premiere takes effect on Refresh; export validation still checks the captured sequences against the whole project.

## Current scope — metadata restored

Publisher reads saved `Buck5EditKey` and `Buck5TaskKey` values when the panel opens or discovers a sequence, validating them against the current production hierarchy. Individual and bulk assignment changes write those keys back to sequence metadata. Changing an Edit clears its Task. Save the Premiere project to persist changes to disk.

Refresh preserves this session’s choices, including assignments whose metadata write failed. Read/write failures display a notice without blocking destination checks or publishing with valid session selections. Reopening the panel restores the last successfully saved mapping. Version choices remain session-only.

## 1. Objective and scope

Load the production’s Edit → Group/Tasks hierarchy in one BUCK5 request, retain it for the Publisher session, and persist each Premiere sequence’s selected Edit and Task keys in its ProjectItem metadata. Resolve current entity names from Aquarium and use the Edit Group in the editorial render destination.

Extend the existing Solid/UXP Publisher and generated client. Preserve per-sequence assignment rows, bulk assignment, explicit/automatic versions, MOV/OTIO/MP4 naming, Desktop bridge behavior, and the existing rehearsal restrictions. This feature does not enable live Aquarium uploads or implement AME completion tracking.

All new Premiere interaction stays UXP-native. No CEP, ExtendScript, JSX bridge, or evalScript is needed. The existing native addon for launch environment access remains unrelated and unchanged.

## 2. What actually exists in this repository

| Concern | Current implementation | Required adjustment |
| --- | --- | --- |
| UI | `src/client/Publisher.tsx`, `SequenceAssignments.tsx`, `SequenceSelection.tsx`; Solid signals and native select controls through the custom renderer | Reuse these controls and row state; no new UI library or store |
| Client | `@buck5/uxp-client`, obtained through `DesktopConnection.apiClient()` | Use generated `postAdvancedTraverseByKey`; there is no `buck5/client.meshql()` wrapper here |
| Production identity | `LaunchContext.projectId` and `projectName`; `contextApi.launchProject()` | Keep launch context authoritative; do not infer Aquarium identity from a workfile |
| Edit/Task choices | `contextApi.edits()` and `tasks()` in `src/publisher/context.ts` already query Aquarium | Replace separate queries with the bulk hierarchy; no filesystem menu implementation needs removal |
| Assignment state | `SequenceAssignment` in `src/publisher/assignments.ts`, keyed by sequence GUID | Keep `editId`, `taskId`, and independent `version`; resolve names from the hierarchy |
| Persistence hooks | Optional `PublisherHost.readAssignment()` and `saveAssignments()` in `src/publisher/types.ts` | Adapt and implement these hooks; neither native nor browser host currently implements them, and the UI does not call them |
| Native sequence adapter | `src/publisher/premiere.ts`; `SequenceInfo.id = sequence.guid.toString()` | Keep raw Premiere objects behind the host boundary |
| Output formatting | `contextApi.formatRenderPath()`; local `ppro_edit_render` fixture or temporary `dcc_shot_movie_render` adaptation | Add Group to the render layout and retire the render-specific Shot adaptation after replacement is verified |
| Version resolution | `src/publisher/output.ts::resolveRenderOutput()` | Keep exact-parent scanning, positive integer validation, padding, and collision checks |
| Existing Aquarium versions | `contextApi.versions()` | Keep this separate from hierarchy caching; published versions also occupy version numbers |
| Path handling | `src/paths.ts`, `src/publisher/files.ts`, `src/templates/local.ts` | Preserve canonical/native path distinctions, platform roots, grants, and token sanitation |
| Diagnostics | Publisher `run()`, `setError`, `assignmentResults`, `report`; no shared Publisher logger | Use existing user-facing status plus a small consistent console diagnostic prefix |
| Transactions | No reusable locked-access transaction helper in `src` | Implement the small metadata transaction inside the native adapter; do not invent a general transaction framework |

`collectFolderNamesByLevel()` and a generic Production crawl for Editorial destination discovery are not present in this checkout. Dependency/media scanning is separate and must remain intact.

The working tree already contains unrelated UI and test edits. Integrate with its current content; do not reset or replace those edits with an older Publisher implementation.

## 3. Bulk hierarchy API and normalization

Extend `src/publisher/context.ts`, keeping transport and response validation together. The generated SDK method already accepts `query` and `aliases`:

```ts
import { postAdvancedTraverseByKey } from '@buck5/uxp-client';

const { data } = await postAdvancedTraverseByKey({
  client,
  path: { key: production.id },
  body: EDIT_HIERARCHY_QUERY,
});
```

This uses `POST /advanced/traverse/{key}`, with `production.id` from `contextApi.launchProject(launchContext)`. Do not use the unrooted `/advanced/query/aql` method or introduce a direct Aquarium fetch/authentication path. `DesktopConnection.apiClient()` preserves the configured transport and local template interception.

Retain the supplied query as the proposed graph contract:

```json
{
  "query": "# -($Child, 3)> item.type == 'Edit' VIEW $view",
  "aliases": {
    "view": {
      "editKey": "item._key",
      "editName": "item.data.name",
      "editGroup": "# <($Child, 1)- item.type == 'Group' VIEW $editGroupView",
      "tasks": "# -($Child, 2)> item.type == 'Task' VIEW $taskView"
    },
    "taskView": {
      "taskKey": "item._key",
      "taskName": "item.data.name"
    },
    "editGroupView": {
      "editGroupKey": "item._key",
      "editGroupName": "item.data.name"
    }
  }
}
```

The existing Edit query uses depth 2 and the existing Task query uses `# -()> 0,0 $Task VIEW item`. The replacement changes both traversal shapes. Verify the supplied depth, parent Group, Task relationships, and alias response on a real production before claiming it returns the complete hierarchy. Do not silently fall back to per-Edit requests if it returns unexpected data.

Define raw response types for `editKey`, `editName`, `editGroup[]`, and `tasks[]`, but validate the actual response as unknown. Normalize immediately into this repository’s `Entity` convention:

```ts
interface PublisherEdit extends Entity {
  type: 'Edit';
  editGroup: Entity; // type: 'Group'
  tasks: Entity[];   // type: 'Task'
}
```

Keep `id` throughout the application; Aquarium `_key`, raw `editKey`/`taskKey`, and the metadata properties map to those IDs at boundaries. Adding a second `{ key, name }` domain alongside `Entity` would duplicate identity conventions.

Normalization must:

- Require an array response, nonempty keys, and nonempty names. Preserve the client’s existing support for string/numeric keys by normalizing valid keys to strings.
- Treat a missing/null Task collection as empty, but reject an unexpected non-array collection rather than turning a malformed response into a successful empty hierarchy.
- Exclude an Edit with no valid Group and return a useful diagnostic. For multiple distinct parents, mark the Edit invalid rather than selecting an arbitrary path. The original first-element rule is safe only after the single-parent contract is verified.
- Detect conflicting duplicate IDs; do not merge different entities by display name. Deduplicate identical rows if traversal produces them.
- Sort Edits and each Edit’s Tasks by name unless a meaningful upstream order is explicitly established. Preserve keys as selection values; duplicate labels remain distinct entities.

## 4. Session lifecycle, caching, and validation

Keep one normalized hierarchy in Publisher state. Derive both the bulk Task menu and each row’s Task menu from the selected Edit. Remove `contextApi.tasks()` calls from `assign()`, `choose()`, bulk apply, and `assignedOutputs()`.

Load once when the connected Publisher mounts for a production. The existing Refresh sequences action may explicitly refresh the hierarchy as well; make that behavior clear in its label/status. Do not refetch when selecting an Edit, Task, or sequence.

Invalidate on launch production change, connection/backend change, or component disposal. `apiClient()` creates a new client object on each invocation, so object identity is not a stable cache key. Prefer component-owned cache state and a request generation token; discard late responses from a previous refresh or context. Keep sequence mapping state scoped to the native project GUID as well as the launch production.

Initialization can inspect the native project and fetch the hierarchy concurrently. Read one mapping per sequence after obtaining the native project identity, with bounded concurrency and isolated failures. Validate stored keys only against a successfully loaded hierarchy. Preserve raw stored values in memory until then.

On API failure, show that Editorial data is unavailable, disable dependent publishing, and retain metadata. Never clear metadata because a request failed. A successful empty response and a failed request are different states. Retry through the existing refresh action.

Replace `contextApi.validate()`’s repeated Edit/Task fetches with a pure lookup against the normalized project hierarchy. Return an `EditContext` containing current names, including the Group, rather than accepting stale copied names. Preserve `contextApi.versions()` calls and existing output/host checks. Within a batch, fetch existing versions once per distinct Task when appropriate, retaining duplicate-destination rejection.

The request target is one hierarchy request per load/explicit refresh, not one total network request for all Publisher activity. Version discovery and template formatting remain separate requests. The currently unwired `aquariumPublisher.createVersion()` calls `contextApi.validate()` too: migrate that caller explicitly. Before future remote writes, use a deliberate fresh bulk validation per publish attempt rather than weakening ancestry checks or adding per-sequence hierarchy calls. Live Aquarium publishing remains disabled in this increment.

## 5. Mapping domain and UI behavior

Extend `src/publisher/assignments.ts` with pure helpers for restore, Edit changes, and resolving the selected context. A metadata-facing representation can use:

```ts
interface SequenceEditMapping {
  editId: string | null;
  taskId: string | null;
}
```

Keep the existing `SequenceAssignment` row’s empty-string convention at the UI boundary, and retain its `sequenceId` and `version`. Do not persist version as part of the mapping. Existing `versionFromName()` only seeds the version input; sequence names must never infer an Edit or Task.

| Stored state | Restored UI |
| --- | --- |
| Edit exists; Task belongs to it | Restore both IDs |
| Edit exists; Task missing or belongs elsewhere | Restore Edit; clear Task |
| Edit missing or excluded as invalid | Clear both |
| No metadata | Unmapped |
| Read failure | Unmapped with a sequence-specific warning |

No restoration by name, path, or sequence label. Stale mappings are cleared in UI state only; opening or refreshing Publisher must not automatically rewrite the project. Explicit selection/remapping persists the replacement.

Row Edit changes clear Task immediately, even if both Edits contain Tasks with the same label. Row Task changes validate membership locally. Persist partial mappings and explicit clears as well as complete mappings. Changing only the version does not write metadata.

Bulk Edit/Task controls are staging controls: changing them does not mutate every sequence. The existing Apply to selected action must validate the chosen pair once, write all selected sequences, and update only those rows. Deselected sequences retain their mappings.

Separate mapping persistence status from destination-check results. Report saving, saved in project, or failed distinctly; destination checks must not erase a metadata write error. On failure, retain the requested selection with an explicit unsaved/retry state and block affected rows from publishing until persistence succeeds. Serialize writes so a slower earlier selection cannot overwrite a later selection. The existing global `run()` silently ignores calls while busy; do not use it as a queue that can drop a mapping update.

## 6. Premiere UXP metadata adapter

Implement behind `PublisherHost` in `src/publisher/premiere.ts`, optionally extracting native XMP operations into `src/publisher/metadata.ts`. Keep Premiere objects out of UI props. Adapt the existing read/save hooks rather than adding a second persistence interface.

The current `SavedAssignment` is a schema-1 JSON shape requiring project/edit/task/template, and `parseAssignment()` rejects partial mappings. It has tests but no native storage implementation. Replace or adapt these unused hooks and serialization helpers together; do not accidentally use that JSON payload as a third authoritative store. Check for external consumers before removing exports. There is no demonstrated stored JSON migration to perform.

Use clearly named `premiereProjectId` parameters: the existing host `projectId` refers to the native project GUID, while `context.project.id` is the Aquarium production key. Never mix them. Bind read/write operations to the expected native project and sequence GUID; verify the active project before and after async preparation. Reuse the project/path checks from `boundSequence()` where applicable without requiring an export preset or output path merely to edit metadata.

Store exactly these required properties on `await sequence.getProjectItem()`:

```ts
export const BUCK5_EDIT_KEY_METADATA = 'Buck5EditKey';
export const BUCK5_TASK_KEY_METADATA = 'Buck5TaskKey';
```

### Schema registration

Use a lazy native require, consistent with the existing adapter, so browser builds do not load `premierepro`. Prefer `ppro.Constants.MetadataType.TEXT` over the unexplained numeric literal `2`; Adobe’s sample uses this named constant. Confirm its availability on the minimum supported host and reflect it in the narrow local API types. [Adobe metadata sample](https://github.com/AdobeDocs/uxp-premiere-pro-samples/blob/main/sample-panels/premiere-api/src/metadata.ts)

Register the fields with labels `Buck5 Edit Key` and `Buck5 Task Key`. Memoize an in-flight initialization promise for the native host session; reset it on failure so a retry is possible. Handle partial registration where the first field already exists and the second still needs creation.

`addPropertyToProjectMetadataSchema()` returns `Promise<boolean>`. The reference does not specify a duplicate-field error contract. Do not treat every false result or exception as “already exists,” and do not cache an unverified failure as success. Confirm repeated registration behavior in Premiere and only suppress an identified duplicate condition or one proven by a successful metadata round trip. Missing capability and genuine registration failures must remain actionable. [Adobe Metadata API](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/metadata)

### Read and write

Read the ProjectItem packet with `Metadata.getProjectMetadata()`. Parse it with `require('uxp').xmp.XMPMeta`, preserving unrelated fields. Missing/empty properties normalize to null; malformed XMP is a read failure, not an empty mapping. [UXP XMPMeta](https://developer.adobe.com/premiere-pro/uxp/uxp-api/reference-js/modules/uxp/xmp/xmp-classes/xmp-meta)

Adobe’s project-metadata sample uses `http://ns.adobe.com/premierePrivateProjectMetaData/1.0/`. Use the project metadata namespace and verify the exact custom-field property paths and `updatedFields` names by reading back a registered field in Premiere. Do not assume project metadata and source media XMP use interchangeable property names. Avoid regex/XML string editing. [Adobe metadata sample](https://github.com/AdobeDocs/uxp-premiere-pro-samples/blob/main/sample-panels/premiere-api/src/metadata.ts)

Prepare all asynchronous work before taking the lock: resolve target sequences and their ProjectItems, read packets, modify XMP, and serialize. Prefer empty strings for explicit clearing if confirmed by host round-trip tests. Normalize both empty and absent values identically on read.

Create and consume metadata Actions synchronously within the transaction:

```ts
let committed = false;
project.lockedAccess(() => {
  committed = project.executeTransaction((compoundAction) => {
    for (const entry of prepared) {
      compoundAction.addAction(
        ppro.Metadata.createSetProjectMetadataAction(
          entry.projectItem,
          entry.serializedMetadata,
          [BUCK5_EDIT_KEY_METADATA, BUCK5_TASK_KEY_METADATA],
        ),
      );
    }
  }, 'Set Publisher Edit Mapping');
});
if (!committed) throw new Error('Premiere did not save the sequence mapping.');
```

No async callbacks, promises, or awaits inside either callback. No Actions escape their lock/transaction scope. Bulk apply should prepare every selected item before one transaction, so preparation failures do not partially commit the batch. Check the transaction result and verify the resulting fields before reporting persistence success. [Adobe Project API](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/project), [Adobe action lock rules](https://github.com/adobe/eslint-plugin-premierepro/blob/main/docs/rules/require-action-lock-scope.md)

Metadata changes become durable on project save. “Saved in project” means committed to the open project; it does not claim the `.prproj` has already been written to disk. Do not auto-save the whole project on each selection. Preserve the existing explicit workfile/rehearsal save flow and verify save/reopen persistence manually. Refresh should reread metadata so native Undo/Redo can be reflected in the panel.

Failures should identify the native project/sequence and requested Edit/Task IDs in diagnostics, without logging authentication data or entire metadata packets. A read failure for one sequence must not prevent others from restoring. The browser adapter should report unsupported persistence explicitly, while tests inject a working mock; it must not pretend native writes succeeded.

## 7. Grouped render paths in this project

The requested Group level is a real change. The project root and application token are existing conventions that should stay intact:

```text
{projectRoot}/Production/edits/{editGroup}/{edit}/{task}/ppro/render/{edit}_{task}_v###/{edit}_{task}_v###.{ext}
```

Example:

```text
/buck/work/current/ProjectA/Production/edits/Campaign/Main_Edit/Edit/ppro/render/Main_Edit_Edit_v012/Main_Edit_Edit_v012.mov
```

`projectRoot` is the established BUCK production root, not the parent of the current `.prproj`. `buckProjectFolder()` provides native platform roots; template formatting uses platform-aware base definitions. Preserve `/buck/work/current`, Windows UNC behavior, `canonicalPath()`, and native UXP access grants. Do not substitute `/buck/{project}` or rename `ppro` to `premiere` as part of this change.

Keep formatting outside UI components, at `contextApi.formatRenderPath()` and the template/path layer. Extend `EditContext` with the resolved Group, retaining Entity-shaped values for downstream adapters. Resolve all path names from the current hierarchy. Keep existing token trimming, invalid-character sanitation, and case preservation; keys are identity, sanitized names are path tokens. Group names must receive the same sanitation. Colliding sanitized names must still trigger duplicate-path checks.

The formatter accepts positive numeric version strings (for example `12`) or `*`; it adds the `v` prefix and existing minimum-three-digit padding. Do not pass `v012` into an API that currently expects `12`.

### Template integration and rollout

Preserve the existing `postTemplatesFormat()` transport and local template tooling. Add `editGroup` to the render request. Make the grouped render root explicit, for example through a render-only template root, and use it from `ppro_edit_render`. Do not blindly change the shared `edit_root` definition: it also affects proposed workfile and publish templates, and moving those layouts is outside this feature.

Update the executable render fixture in `src/templates/fixture.json`, its exact JSON copy in `docs/LOCAL_EDIT_TEMPLATES.md`, and template tests together. Preserve unrelated work/publish templates unless their migration is separately requested. Document the difference between the new render layout and those existing templates.

The current production branch still uses a Shot-template compatibility adapter; the local fixture is not proof that the server supports `ppro_edit_render` or `editGroup`. Before switching production formatting, verify both wildcard and concrete grouped paths against the deployed server. Remove the Editorial Shot adaptation only with a verified replacement. Reject an incompatible server path with a clear template-contract error; never silently publish into the old ungrouped location. Updating this repository does not update Desktop/server templates.

Do not move existing renders. The new resolver scans only the grouped render root. Continue including Aquarium’s published Task versions to avoid known version reuse, and document that legacy ungrouped files not represented in Aquarium are outside the new scan.

## 8. Output, version, and Desktop integration

Retain `resolveRenderOutput()` and its exact-parent wildcard matching. It already avoids a recursive Production crawl. Require the wildcard to occur only in the version folder/filename, and verify the concrete output belongs to the expected render root before using it. Keep explicit-version conflict errors, highest-used-plus-one selection, and batch duplicate-destination checks. Version discovery remains a check, not a distributed reservation.

Fix the existing read-only-check gap when changing this flow: `materialize = false` still calls `files.resolveFolder(stableParent)`, whose native implementation creates missing folders recursively. Provide a lookup-only filesystem operation for destination checks. A missing render root means no local versions only when absence is confirmed; permissions, offline mounts, and other I/O failures must not be interpreted as an empty directory. Create directories only after the selected batch passes validation and execution is requested.

Preserve paired MOV, OTIO, and preview MP4 basenames and all existing collision checks. Keep export presets, dependency validation, source project binding, and save behavior. No fallback path may be built from a Premiere sequence name.

Audit `src/publisher/rehearsal.ts` when adding Group to `EditContext`: its explicit context clone currently copies only project/edit/task and would drop the new field. Review `driver.ts` and the rehearsal context handler, which serialize every context entry as an Entity. Keep the expected Desktop context contract explicit; do not blindly expose nested `tasks` collections through those adapters.

Maintain the explicit `workfileContext`/`source_path` handoff that prevents Desktop from replacing per-sequence assignments with the source workfile’s context. Aquarium action execution stays disabled; see `docs/AQUARIUM_PUBLISH_FLOW.md` for the separate endpoint and render-completion work.

## 9. Implementation boundaries and order

1. Add normalized hierarchy types and response validation in `src/publisher/types.ts` and `context.ts`; test the generated request, aliases, and production root key.
2. Add mapping restore/change/resolve helpers in `assignments.ts`, adapting the unused SavedAssignment contract to support partial/cleared mappings.
3. Implement native schema/XMP/transaction persistence in `premiere.ts` or a focused `metadata.ts` helper; update `PublisherHost`, browser behavior, and native mocks.
4. Update `Publisher.tsx` initialization, refresh invalidation, row changes, and bulk apply. Derive Task choices from cached Edits; integrate persistence status and retry handling.
5. Update all context-validation callers to use the hierarchy without per-Edit/sequence fetches, retaining checks needed before future remote writes.
6. Add Group to context and render formatting; update local render templates and their handoff document, then verify the deployed template contract before production rollout.
7. Reuse output version logic, separate folder lookup from creation, and preserve batch/file collision behavior and Desktop context snapshots.
8. Remove only obsolete Editorial fetch/format wiring once its callers are migrated. Run automated checks and perform the native acceptance pass below.

No new top-level API/store/transaction framework is necessary. A small native metadata helper is the only clearly useful new module; extend the existing modules for the rest.

## 10. Focused automated validation

Use the existing Bun tests and emitted-panel harness; do not rely solely on source-string assertions.

| Area | Required coverage |
| --- | --- |
| Hierarchy (`tests/publisher.test.ts` or a focused new test) | Exact rooted request and aliases; one load per session/refresh; malformed envelopes; key coercion; missing/ambiguous Groups; duplicate IDs; sorting |
| Mapping (`tests/assignments.test.ts`) | Valid restore; stale Edit; stale/foreign Task; Edit changes clear Task; explicit clears; rename with stable keys; duplicate names with different keys |
| Native metadata (new focused test) | Lazy require; coalesced initialization; retry after failure; known duplicate vs unknown registration failure; unrelated XMP preservation; partial/empty values; false transactions; failed read isolation; wrong-project rejection; serialized writes; bulk preparation failure |
| UI (`tests/panel.test.ts`) | Restored row selections; zero requests on menu changes; bulk apply persistence; deselection/reselection; write failure/retry; API failure preserving metadata; disposal/late responses; native project and launch-production changes |
| Paths (`tests/templates.test.ts`, `tests/paths.test.ts`, Publisher tests) | Grouped render root; `ppro`; macOS/UNC roots; sanitation; numeric/wildcard versions; missing Group; invalid server layout; no unrelated workfile path changes |
| Output | Scan only exact render root; merge local and Aquarium versions; explicit and duplicate-path collisions; missing-directory vs I/O error; destination checks create no directories |
| Desktop/rehearsal | Group survives plan snapshot; current names and IDs reach the correct contract; MOV/OTIO/MP4 pairing and disabled Aquarium actions remain intact |

After implementation, run:

```sh
bun run typecheck
bun run test
bun run lint
```

`bun run test` already runs the standard build, bundle validation, and Bun tests. Also check `bun run build:browser` after changing native module boundaries. Exercise local-template and hybrid builds when those changed paths are part of the rollout and native addon prerequisites are available. Report actual failures separately from pre-existing working-tree issues; do not claim checks ran based on this specification.

## 11. Native acceptance and unresolved contracts

Automated mocks do not establish Premiere persistence or Aquarium graph behavior. Record these checks separately:

- Verify the bulk query against a real production with the expected Group/Edit depth and Task relationships, including multiple Groups and repeated display names.
- Verify TEXT schema registration, repeated registration after plugin reload, namespace/property paths, clear semantics, and read-back in the installed Premiere version. The base manifest requires 25.6; existing hybrid/rehearsal requirements remain separate.
- Map Edit only, then Task; close/reopen Publisher. Save and reopen the `.prproj`; restore both keys. Confirm an unsaved mapping is not described as already written to disk.
- Change Edit and verify immediate Task clearing and persisted partial state. Clear both values. Exercise bulk apply, Undo/Redo plus Refresh, and a sequence rename.
- Rename Aquarium entities without changing keys: selections survive and future paths use new names. Delete/recreate Edit or Task: stale selections clear only in UI until explicit remapping.
- Disconnect Aquarium and simulate one metadata read/write failure: other sequences remain usable, existing metadata survives, and unsaved rows cannot silently publish.
- Switch projects or refresh during pending requests; no stale result or delayed write may apply to the new project.
- Confirm wildcard/concrete grouped paths with the deployed template provider, mounted platform root, and paired media names. Check a new render root without creating it during destination inspection.

Remaining external evidence: the supplied bulk graph query, duplicate-schema behavior, actual custom XMP field paths, deployed grouped template support, and native project-save persistence. These are verification items, not reasons to invent fallback identities, silently swallow errors, or claim native completion.

## 12. Implementation report

When the feature is implemented, report changed files and reused modules, the exact `postAdvancedTraverseByKey` request, metadata registration/read/write locations, cache invalidation and restore behavior, grouped path examples, removed compatibility wiring, automated results, and native checks actually performed. Keep incomplete host/server checks explicit.

## Implementation record — 2026-10-03

- `context.ts` now calls generated `postAdvancedTraverseByKey` with the complete aliases query; validates, normalizes, deduplicates, sorts, and excludes missing/ambiguous Groups with diagnostics. Publisher caches this per mount/launch context and refetches only on explicit refresh or context changes.
- `assignments.ts` contains ID-based restore/change/context resolution. The unused schema-1 JSON serializer was removed; the existing host hooks now support partial and cleared two-key mappings.
- New `metadata.ts` implements lazy native runtime access, TEXT schema registration, XMP read/write, serialized writes, one transaction per batch, context guards, false-result handling, and read-back verification. `premiere.ts` exposes it through the existing host adapter; browser persistence fails explicitly.
- `Publisher.tsx` restores mappings in bounded batches, derives all Task menus locally, persists row edits and bulk Apply, retains failed selections with Retry, and blocks publishing unsaved rows. Refresh rereads metadata without automatically clearing stale values on disk. Normal project save makes committed changes durable.
- New `paths.ts` shares token sanitation and validates the grouped `ppro` render suffix. `context.ts` requires `ppro_edit_render` from either the server or local fixture and rejects old layouts, wrong production names, or inconsistent roots. The legacy Shot render adaptation is removed; **production use requires the deployed grouped template contract**. This rollout gate is enforced at runtime; live server support is not claimed.
- `files.ts` distinguishes lookup from creation by inspecting children of an accessible production root. Destination checks create nothing; errors accessing the mount or directory are not treated as empty version history. `output.ts` retains exact-root scanning and combines local/Aquarium versions.
- The Group survives the rehearsal context snapshot. Current workfile/publish fixture paths and dependency scanning remain unchanged; only render fixture paths gain Group. Aquarium uploads remain disabled.
- New suites: `edit-hierarchy.test.ts`, `publisher-metadata.test.ts`, `publisher-output.test.ts`. Existing Publisher, panel, template, assignment, and Aquarium-adapter tests were migrated. The emitted UI harness checks request counts, Task clearing, bulk persistence, retry, API failure preservation, and restore after remount.

Validation completed: `bun run test` passed the production build, UXP bundle validation, and all 93 tests (1,453 assertions); `bun run typecheck`, `bun run lint`, and `bun run build:browser` passed. `BUCK5_TEMPLATE_PROVIDER=local bun run build:hybrid` passed with both macOS addon architectures and UXP validation. `git diff --check` passed.

Native verification still required: real MeshQL traversal results, custom metadata property paths/duplicate registration, save/reopen round-trip, and wildcard/concrete paths from the deployed template provider. No server templates or Aquarium records were changed by this implementation.
