# BUCK5 Adobe panel production plan

Draft for pipeline and editorial review · 13 December 2026 · [Code audit and baseline](ADOBE_DCC_RESEARCH.md)

**Approved design** — [336 px Publish dock in Figma](https://www.figma.com/design/jE4OyinVePbxuMMmpCmz7u/BUCK5_UXP_PANEL?node-id=38-251) · [Sequence setup window](https://www.figma.com/design/jE4OyinVePbxuMMmpCmz7u/BUCK5_UXP_PANEL?node-id=35-136) · [Interactive canvas](design/index.html). The local prototype uses fictional data, keeps changes in memory and simulates the Desktop handoff. The [implemented pilot](PUBLISH_PILOT.md) awaits native host and sandbox acceptance.

**First production milestone** — on both macOS and Windows, an editor publishes two Premiere sequences with different master settings from one saved project. Aquarium shows six PublishFiles and two Task Versions, each with its own MP4 and OTIO. An interrupted upload resumes without repeating a render or creating another record.

## Confirmed scope

| Area | Decision |
| --- | --- |
| First release | Premiere Pro on macOS **and** Windows. After Effects has a separate pilot. Its readiness does not gate Premiere. |
| Panel | Publish is the only custom view. Open, Save and Load are direct launchers for the existing BUCK5 dialogs. |
| Execution | The Adobe panel prepares selections and outputs. Desktop Publisher owns final review, comments, validation, execution and Retry. |
| Successful sequence | Verify MOV, MP4 and full-timeline OTIO. Register all three as PublishFiles. Create or reconcile one Task Version and upload **MP4 and OTIO to that same Version**. Keep the MOV on disk. |
| Encoding | Batch default with per-sequence overrides. AME renders one ProRes MOV per sequence, either 422 HQ or 4444 with optional alpha. Include audio on all three variants. FFmpeg derives the review from the verified master. Both videos retain the source resolution. |
| Workfiles | One project/task workfile history for all edits in the application. Save in task → app order. Production uses Save As once before export. All selected renders and Aquarium Task Versions share the new workfile number. |

Keep implementation in this panel repository until the package handoff. Desktop, Python, backend and Svelte sources remain read-only references. The audit records the baseline before the approved dock was implemented.

## Decisions to close

| Decision | Recommended starting point | Why it matters |
| --- | --- | --- |
| Supported builds | Start with the previously exercised Premiere 26.5 and matching AME on both platforms. Confirm minimum versions and supported CPU architectures. | The current package emits a 26.2 minimum and queue start requires 26.3. Adobe lists [After Effects 27.1 UXP as public beta](https://blog.developer.adobe.com/en/publish/2026/11/uxp-plugin-support-comes-to-after-effects-public-beta-now-open). |
| Preset qualification | Test the audio-enabled alpha candidate. Confirm alpha interpretation, review background and stereo downmix policy. | The original alpha preset disables audio. A straight conversion to opaque YUV can discard alpha without compositing against a defined matte. |
| Storage safeguards | Use a separate rehearsal root, immutable production versions and a shared project and render version saved before production publishing. | Confirm overwrite, recovery and approved dependency roots. |
| Entity and templates | Confirm server names for the agreed work and render patterns, and legacy Shot support. | Desktop must browse the correct task and resolve the shared project file independently of sequence assignments. |
| After Effects | Pilot selected compositions with a separately agreed Shot/Asset/Edit mapping and outputs. | Premiere timelines, OTIO and AME presets cannot define the AE contract by themselves. |
| Environment and ownership | Identify the deployed Desktop/daemon versions, corresponding OpenAPI snapshot, sandbox project/task, approved filetypes, signing identity and release owner. | These determine the API tests, native acceptance environment and package release path. |

## Server paths

```text
<project>/Production/edits/
  render/<creative>/<edit>/<task>/<app>/<stem>/
    <stem>.mov
    <stem>.mp4
    <stem>.otio
  work/<task>/<app>/<project>_<task>_<version>.<ext>

stem = <creative>_<edit>_<task>_<version>
```

Creative is the Aquarium Group under Edits. Use the Edit and its Task, with a validated application shortname. For Premiere the proposed tokens remain `ppro`, `prproj` and a version padded to at least three digits. The application folder is the only app-specific part of the render path. Register the final files in place.

Example workfile `Orbit/Production/edits/work/Edit/ppro/Orbit_Edit_v012.prproj` serves both `Launch_Hero_30_Edit_v012` and `Launch_Social_15_Edit_v012`. The current panel render builder already follows the requested order. Shot Tracker's `src/lib/workFile.ts` derives the reversed work directory. Coordinate a separate reader update with that owner. Test a task-first lookup with a legacy read fallback. Never dual-write workfiles.

## Artist workflow

### Ready to publish at 336 px

Publish is the home view. The compact dock shows the active BUCK5 project, connection, Premiere workfile and selected sequences. Keep Open, Save and Load in the top strip. Each opens its corresponding Desktop tool directly. Do not build additional host-specific views for these actions.

- Use the [narrow frame](https://www.figma.com/design/jE4OyinVePbxuMMmpCmz7u/BUCK5_UXP_PANEL?node-id=38-251) as the implementation reference. At 336 × 604 px, six 53 px rows fit in the scrollable list. Keep the batch status, file count and **Publish** button outside that list. The [wider alternative](design/compact-04.png) is retained for design history.
- Put the Premiere sequence and effective ProRes option on the first line. Show the output stem `<creative>_<edit>_<task>_<version>` on the second line, e.g. `Launch_Hero_30_Edit_v012`. Preserve the version suffix. Allow exceptionally long names to wrap. Keep each row accessible by keyboard. Clicking a row opens setup at that sequence.
- The stem is a preview. Never parse it to recover IDs. For example, an Edit called `Hero_30` contains an underscore. Derive both the stem and the actual publish target from the same validated Aquarium records. An invalid row shows a reason in place of the filename. An empty selection prompts the artist to select sequences in the Premiere Project panel.
- **Set up sequences** opens at the first blocked row. **Edit mappings** remains available for corrections. Once all rows are valid, **Publish** is the only primary action. It hands the batch to Desktop Publisher for comments, final review, validation, execution and Retry. Never mark a handoff as a completed delivery.

### Set up sequences

1. Snapshot the current project, source revision and selected stable sequence IDs. Read the stored [sequence metadata](../src/publisher/metadata.ts). A duplicated sequence needs its own verified assignment. Never carry a batch into a different project.
2. In the [separate setup window](design/publish-02.png), choose Creative under Edits, then a child Edit and one of its Tasks. Resolve IDs within the active Aquarium project and check ancestry and permissions. Changing a parent clears dependent choices. Keep missing, inaccessible or stale items visibly blocked.
3. Preview the resolved folder, all three filenames, the automatic batch version or a manual override at least as high, dimensions, timing, batch range and effective preset. **Save mappings** should persist the three Aquarium keys on the corresponding sequence using the existing metadata mechanism. Disclose that saving the Premiere project can include other pending changes. Verify the write, project save and readback before reporting that the mapping is saved. Cancel discards draft changes. Saving a mapping must never start a render or create a Version.
4. On Publish, recheck identity, selection, authorization, project save state, preset availability and disk and Aquarium versions. Treat a changed target or version as an updated preview requiring review. Block duplicate resolved paths. The fixture conservatively blocks duplicate Task targets in one batch until explicit multi-version allocation is agreed. Lock out repeat dispatch while Desktop owns a run.
5. Preserve Rehearsal for qualification with an isolated root and no Aquarium writes. The mock shows the Production state. Expose mode and any global AME queue start choice before execution, including the risk to unrelated queued jobs. Show per-sequence progress and recovery while Desktop owns a run.

**Design checks** — the interactive fixture starts with ten sequences. Exercise the tenth row, cancel edits, remove a parent mapping, change Task, switch presets, check stale records, and compare the preview against the exact render folder. Require native tests for scrolling, small heights, focus, Unicode names, selection changes during setup, duplicate names, project switches and reopen with persisted mappings. Add every new Figma iteration in fresh frames and preserve all earlier versions.

### Encoding rules

Use a finite preset map. [Apple documents alpha support in the ProRes 4444 family](https://support.apple.com/en-us/102207). The requested choices produce three valid masters.

| Master switch | Alpha | Asset policy |
| --- | --- | --- |
| ProRes 422 HQ | Disabled and cleared | `BUCK_Prores422HQ_Stereo.epr` from the supplied 25.0 folder. |
| ProRes 4444 | Off | `BUCK_Prores4444.epr` from the supplied 26.0 folder. |
| ProRes 4444 | On | [Audio-enabled alpha candidate](design/presets/BUCK_Prores4444-Alpha_Stereo.epr). Validate both alpha and stereo audio in AME before distribution. |
| Review, fixed | Opaque | FFmpeg from verified MOV at source resolution. Remove both H.264 EPR dependencies. |

See the [read-only preset comparison](ADOBE_DCC_RESEARCH.md#supplied-ame-presets) for identifiers and verification limits. Distribute the approved revisions through a versioned package asset directory or a managed share accessible on both platforms. Resolve logical preset IDs to UXP file handles. Never hardcode a user account, AME preferences version or Mac path in the shipping panel.

**Inheritance** — store a batch master choice and an optional complete override per stable sequence ID. Valid master choices are 422 HQ, 4444 and 4444 with alpha. Editing an inherited row starts from its current effective choice. Batch changes affect inherited rows only. “Use batch” removes the override. Preserve overrides on refresh in the same project and clear them on project switch. Keep the range shared and the H.264 review fixed. Show the effective master in every row and Desktop group. A batch change must never erase an explicit 4444 alpha override.

**Driver changes** — replace the single preset argument in `buildPlans` with per-sequence resolution. Carry the matching granted file into each run. Update `validateBatch` and `destination` in [publisher.ts](../src/publisher/publisher.ts) to validate each plan against its own approved file. Retain the project, range, sequence uniqueness and output-folder checks. Freeze choices at Desktop handoff. A retry uses that snapshot even if the artist has changed defaults. Remove preview preset discovery, the preview EPR path, the second AME job and the second-job queue barrier. Update driver, UI, browser fixture and tests together.

On a switch back to 422 HQ, clear alpha in state and in the plan. Resolve each asset by approved identity and revision. Check availability, readability, uniqueness and Premiere's reported extension. Show missing asset details before Desktop opens. Do not silently fall back or expose an arbitrary production preset picker. Preserve the chosen preset identity in recovery data. Validate codec/profile, channels, frame rate, range, color and audio from actual outputs. The extension alone is insufficient.

### Master and review pipeline

1. Validate all plans and access to the FFmpeg and ffprobe service before writing. Reject odd source dimensions with a clear error under the approved 4:2:0 recipe. Never silently resize, crop or pad. Verify the sequence dimensions and frame rate against the MOV and MP4.
2. Save once. Write and validate each full OTIO. Queue **one** AME master per sequence using Full or In/Out. Only start the global queue if selected, after all masters are accepted. Preserve Desktop phase ordering so a first-item wait never prevents the final submission.
3. Finalize each master after correlated completion and media validation. Run FFmpeg on the resulting MOV. Rehearsal follows the same local steps through review verification, with no Aquarium writes. A queued or paused master must remain pending.
4. Use Shot Tracker’s `reviewTranscodeArgs` settings without its scale filter. The command below represents a structured argument vector. Use the resolved native input file and an exclusive run-specific hidden temporary output beside the destination.

```text
ffmpeg -n -i <master.mov>
  -c:v libx264 -profile:v high -pix_fmt yuv420p
  -b:v 8000k -maxrate 8000k -bufsize 16000k
  -g 10 -keyint_min 10 -sc_threshold 0 -movflags +faststart
  -c:a aac -b:a 128k -nostats <.run-id.partial.mp4>
```

5. Require a successful exit and probe the output. Check dimensions, duration, frame count, timing, expected audio, stream profile and decode integrity. Promote to the final path without replacing an existing file. A leading dot keeps the partial invisible to Shot Tracker's Edit scan. Preserve the known-good MOV and OTIO if encoding fails.
6. Register all three PublishFiles, create one Version and upload MP4 then OTIO under its key. Verify both media records and playback. Journal each result independently so Retry can finish just the missing attachment.

**Pilot execution** — the hybrid add-on now invokes fixed FFmpeg and ffprobe operations. See the [pilot guide](PUBLISH_PILOT.md) for installation and testing.

**Desktop alternative** — Shot Tracker calls an iframe plugin command. The Adobe driver has no proven access to that transport. Preferred owner is a narrow Desktop/daemon review-encode operation with input/output IDs, cancellation, progress, exit status and probe results. Prove availability with the Desktop team. If unavailable, evaluate an explicitly scoped native helper in the panel’s hybrid add-on for macOS and Windows. Neither option should accept arbitrary shell commands. Check binary sourcing, codec availability, version and deployment on both platforms.

## Package design

Proposed destination **`packages/buck-adobe-uxp-panel`**, private application package, with final manifest name and permanent Adobe plugin ID confirmed before distribution. Keep it buildable in this repository until the BUCK5 owner integrates it. Record an explicit workspace entry, build scripts, dependency pins and platform artifacts in the eventual handoff.

```text
packages/buck-adobe-uxp-panel/
  package.json    tsconfig.json    vite.config.ts    uxp.config.ts
  src/
    index.tsx                         UXP entry and composition
    routes/
      publisher/                     components, contexts, store, api, types
    shared/
      api/                           typed domain operations
      contexts/                      connection and production scope
      libs/                          bridge session, Desktop launchers, paths, recovery storage
      ui/                            accessible controls and theme adapter
    hosts/
      premiere/                      project, sequence, metadata, OTIO, AME
      after-effects/                 only proven AE capabilities
      preview/                       deterministic fixture adapters
    runtime/                         UXP-specific Solid renderer
  native/    scripts/    tests/
```

Keep phase logic independent of Solid, WebSocket and Adobe objects. A route owns its views and state. A driver translates messages to typed operations. An adapter owns native I/O. The session owns the client, launch context and disposal. Create shared modules only after identifying actual consumers. Use the [package style skill](../skills/buck5-package-style/SKILL.md) and [driver skill](../skills/buck5-dcc-driver/SKILL.md) during migration.

- Apply the new-app registry guidance for `@buck5/bridge`, `@buck5/client`, `@buck5/plugin-sdk` and `@buck5/ui-theme`. Verify published peers and exports with the target lockfile. Keep the iframe SDK dormant in Adobe. ToolBase depends on Tauri and belongs in Desktop.
- Test the official client's fetch, optional signals, headers, multipart and generated operations in UXP. Prefer one authoritative SDK and a narrow transport adapter. If a UXP-specific generator remains necessary, document the compatibility exception and automate schema drift checks. Preserve the single bridge dispatcher until an equivalent shared adapter passes fixtures.
- Retain UXP-compatible theme generation where the published stylesheet is unsupported. Validate Tailwind 4 in the browser build separately. Match the workspace's alias resolution, Biome, strict TypeScript and Bun scripts. Keep Adobe, preview and native build dependencies isolated.
- Choose the permanent plugin ID before pilots with persistent grants and journals. Plan recovery and settings migration for installations under the example ID. Keep credentials, local connection files, SDK binaries and source maps out of distributed packages.

## Delivery sequence and exit tests

### 0 · Freeze the contracts

1. Record host, AME, Desktop, daemon, registry, schema and preset versions for one agreed pilot. Preserve the current working tree and identify the intended baseline for the package migration.
2. Compare exact operation sets and model declarations with that release. Make the comparator report missing, extra and changed declarations before attempting captures. Resolve the four formatting failures in a separate scoped change.
3. Add a fake transport around the actual registry. Assert Version JSON, multipart filename, binary bytes, software ID spelling, PublishFile group, comment and returned keys. Include 404 for an absent task, 405 for an unsupported operation, 422 for invalid data and a connection lost after a successful POST.
4. Start Windows qualification immediately. [The native build](../scripts/build-native.ts) now has a Windows x64 candidate that requires a Visual Studio build test. Establish a Windows SDK build, add-on loading and launch-environment smoke test before depending on either platform's filesystem behavior.
5. With approved test access, register a small MOV, MP4 and OTIO in an isolated Task. Create the Version and upload the MP4 and OTIO under the same key. Read back all records, assert no MOV upload and inspect edit playback. Measure large review upload memory use. Confirm the deployed server accepts OTIO alongside video.

**Exit** — a recorded contract and fixture demonstrate exactly which requests are allowed, how the result is verified and when the UI reports failure. No production enablement on a guessed route.

### 1 · Protect the publishing path

- Split plan, validation, rendering, registry and recovery out of the large driver without changing its wire contract. Preserve hierarchy lookup, XMP IDs, local path aliases, version padding and per-sequence Desktop groups.
- Use one mutation coordinator across Publish, Open, Save and Load. Revalidate the active project, assignment ancestry and source revision before writing. Detect a changed sequence between dispatches or stop and require a new plan. Save the workfile once per production batch and reuse it on Desktop Retry. Validate-only must avoid renders, folder creation, registrations and saves.
- Separate rehearsal paths. For production, reserve versions atomically using an agreed service or proven exclusive storage primitive. Check Task Versions, PublishFiles and disk. A race must fail safely. Never delete a registered master on a retry. Treat local journal corruption as a recovery issue.
- Persist intended side effects before submission. Store run, project, sequence, task, version, range, preset revision, canonical outputs, file identity, job identifiers when available, returned IDs and outcome per step. Reconcile uncertain writes against server state and files before allocating another version. If no unique match exists, stop for inspection.
- Track queue, completion, cancellation and error events by job and path where supported. Reject stale events. On missing evidence, require independent media verification or an explicit unresolved state. A stalled file cannot authorize registration. Preserve artist control of the global queue.
- Enforce required steps in both the driver and Desktop. Require three verified PublishFile IDs, a Version ID and separate MP4 and OTIO attachment IDs. A missing route or missing required attachment must fail the Desktop step. Require a verified Save As before exporting any sequence. Inspect an unconfirmed Save As before opening a fresh session. Prevent finish until every sequence is delivered. Preserve successful siblings.

**Exit** — simulate two simultaneous publishers, a failed second sequence, a stalled partial MOV, a canceled FFmpeg job, stale completion, a corrupt journal, a lost POST response, a disconnected bridge and a restart after each write. No duplicate jobs or records, overwritten files, false success or unintended version increases.

### 2 · Deliver the new panel and approved presets

Implement the docked design above against a fixture before connecting the live host. Test a mixed batch with one inherited 422 HQ, one override to 4444 and one to 4444 with alpha. Change the batch default, clear one override, refresh and retry. Verify the exact master file per job and one identical FFmpeg recipe for all three. A missing alpha asset must block only plans requiring it before handoff.

On both platforms test missing and duplicate presets, full and In/Out, square, vertical and widescreen sources, fractional frame rates, stereo and multichannel inputs, nested sequences and transparent graphics. Check actual master dimensions against source, review alignment and stereo mapping. Verify OTIO stays full length. Reimport the transparent master over contrasting backgrounds to check edges and alpha. Repeat in the actual docked UXP panel.

**Exit** — an editor can diagnose a blocked row, publish two sequences to different tasks and recover a review upload without re-rendering. Rehearsal leaves no production files or Aquarium writes.

### 3 · Connect the three Desktop launchers

Wire Open → `OpenDialog`, Save → `SaveDialog`, Load → `LoaderDialog`. Check the deployed bridge contract first. Typed dispatch is present for all three dialogs. Verify the deployed LoaderDialog contract. If a tool is unavailable, explain that in the dock. Preserve the active selection on cancel and refresh the context when a workfile changes. No new Premiere or After Effects workfile browser, version form, bin picker or import logic is in the current scope.

**Exit** — each action opens exactly one existing dialog with the expected connection and production. Check disconnect, unsupported tool, cancel, context change and duplicate clicks. Distinguish opening a dialog from validating its downstream host operation. Track any missing host capability separately.

### 4 · Independently qualify After Effects

Use the [AE UXP API](https://developer.adobe.com/after-effects/uxp/) and a named build to prove panel startup, environment discovery, bridge connectivity, save/open, composition identity and selection, work area, dependencies, metadata persistence, import to project folders, output modules, alpha, rendering and completion signals. Check hybrid add-on availability separately. Record a capability matrix. Treat the Svelte AE helpers as workflow references.

**Exit** — demonstrate one agreed composition publish and one recoverable failure on a supported studio build. Decide whether the output contract includes review media, image sequences, project snapshots or sidecars before enabling those controls. Report unavailable capabilities explicitly. Do not advertise Premiere compatibility as AE support.

### 5 · Package and roll out

Split portable tests from native builds. The baseline Linux CI invokes the hybrid build without provisioning the ignored native artifacts. Add target-specific SDK and architecture jobs, registry access, frozen installs, typecheck, lint, tests, browser preview, manifest validation, native checks and signed installation tests. Align the source and emitted minimum versions. Validate upgrade and rollback on a clean workstation. Confirm the supported distribution channel and signing steps with the release owner.

| Release gate | macOS | Windows |
| --- | --- | --- |
| Native package | Qualify supported arm64 and x64 builds, signatures and grants. | Build and sign the x64 add-on, verify environment strings and installed plugin startup. |
| Files and presets | Resolve the mounted share and `/System/Volumes/Data/buck` alias. | Test UNC roots, drive paths where supported, spaces, Unicode, case differences and UXP grants after restart. |
| End to end | Publish a mixed batch, recover an interrupted upload and verify its master. | Repeat against the same sandbox. Resolve a Mac-origin publish, then verify a Windows-origin publish on Mac. |

Release requires passing evidence on both operating systems. Keep the After Effects pilot separate.

**Release evidence** — record artifact digest, host/build matrix, tested paths, anonymized test IDs, output metadata, reviewer sign-off and recovery instructions. Start with the sandbox, then a named pilot group. Keep the last accepted installer available. Pause new writes on duplicate registration, corrupt output or uncertain delivery. Retain recovery data across rollback and reconcile outstanding runs before resuming.
