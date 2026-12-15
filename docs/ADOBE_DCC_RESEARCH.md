# BUCK5 Adobe DCC integration audit

12 December 2026 · [Proposed implementation plan and decisions](ADOBE_DCC_PLAN.md)

**Recommendation** — keep the Premiere driver and replace the artist-facing workflow in stages. Before artist rollout, prove the Aquarium write contract, protect existing renders, and make failed deliveries recoverable. A successful rehearsal exercises only part of this path.

## Evidence and limits

This review used the current panel working tree, including uncommitted production code. The revision IDs identify checkout baselines. They do not identify deployed builds.

| Source | Baseline | Relevant evidence |
| --- | --- | --- |
| `buck5-uxp-panel` | `8b68ed7` + local changes | [Publish driver](../src/publisher/publisher.ts), [UI](../src/client/Publisher.tsx), [production tests](../tests/publisher-driver.test.ts), generated client and native adapters |
| `pipeline-buck5` | `be81206` | Python app mixins, bridge, Maya/Nuke callbacks, PublishFile client |
| `buck5/packages` | `874f18e7` | Desktop, Tool SDK and dialogs, bridge, generated client, client API, plugin SDK, UI theme, workspace configuration |
| `buck-post-tools-svelte` | `4876d00` | Adobe interaction patterns, host-filtered export choices, Premiere presets and AE output modules |

Paths to external sources below are relative to the named repository or to `buck5/packages`. The reference repositories were read-only. The review did not launch Adobe, start an AME queue, change any project, contact a production API or write to Aquarium. The mounted preset directory denied listing. Its live assets and encoding settings remain unverified.

The current code supersedes conflicting historical notes for this audit. In particular, older documents describe preview-only publishing, Shot routing, registration before rendering and a 149-operation client. The working tree now contains a production branch, Edit assignments, registration **after** rendering and a 197-operation client. These are observations of implementation, not studio approval of those changes.

## Existing MP4 path before migration

1. [Publisher](../src/client/Publisher.tsx) snapshots the selected Premiere sequences. It calls [findPreviewPreset](../src/publisher/plan.ts) for both rehearsal and production. Exactly one nonempty `BUCK_H264_10Mbps.epr` must be present under `/buck/globalprefs/SHARED/AME/presets` or its Windows equivalent. Choosing a MOV file manually cannot replace that dependency.
2. [buildPlans](../src/publisher/plan.ts) stores the master preset, preview preset, sequence identity and one range. The driver asks Premiere to verify the respective output extensions. The MP4 and OTIO share the MOV directory and stem.
3. Following source save and validation, Premiere exports full-timeline OTIO and the driver parses its Timeline schema and tracks. Then the driver queues the MOV and makes a second plan with the MP4 destination and H.264 preset. [The native adapter](../src/publisher/rehearsal-native.ts) calls `EncoderManager.exportSequence(sequence, QUEUE_TO_AME, path, presetPath, range === 'full')` for each job. Both read the sequence directly. No MOV transcode or FFmpeg step is involved.
4. The default is Full Sequence. In/Out affects both videos. OTIO remains full length. Auto-start is off by default. If enabled, the panel tries to start the **entire** AME queue once all planned submissions are accepted, including unrelated queued work. Adobe documents [startBatchEncode and render events](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/encodermanager) and lists 26.3 for batch start.
5. Rehearsal ends at submission and leaves output files on disk. Production [waits for each file](../src/publisher/settle.ts) to be nonempty and either receive a path-matched completion or stay the same size for 30 seconds. It polls every 5 seconds with a 4-hour timeout per wait. These checks do not prove decodability, audio, frame accuracy or successful upload.

### Shot Tracker review encoding

The new plan replaces the second AME job with **FFmpeg from the verified MOV**. Read-only comparison of the `buck-shot-tracker` checkout identified the following sources.

| File | Finding |
| --- | --- |
| `src/lib/reviewSpec.ts` and `src/lib/publishVersion.ts` | The production host recipe is `reviewTranscodeArgs`. It uses libx264 High, yuv420p, 8 Mbps target and maximum, 16 Mbit buffer, GOP 10, minimum keyframe interval 10, scene cuts disabled, faststart and AAC 128 kbps. The panel must omit the 1920 bounding filter to preserve both source dimensions. |
| `src/lib/encodeReview.ts` | The manual encoder reads the MOV and writes a sibling partial before renaming. The panel should use its own unique hidden partial with no clobber, check exit status and probe the output before promotion. |
| `src/lib/renderScan.ts` | The Edit scan accepts MOV, MP4 and OTIO. It skips dot-prefixed entries and can otherwise surface a visible partial MP4 as the review. |
| `src/lib/workFile.ts` | The existing lookup derives `work/<app>/<task>`. The confirmed Adobe layout is `work/<task>/<app>`. Coordinate the reader change separately. Both use project/task files shared across Edit versions. |
| `src/host/sdkHost.ts` and BUCK5 Desktop's `src/shared/handlers/plugin-rez.ts` | Shot Tracker uses iframe SDK command calls. The UXP driver needs a verified cross-platform FFmpeg execution boundary. Desktop source has default Rez mappings for FFmpeg tools. Probe the deployed environment. |
| `src/lib/publishVersion.ts` and `src/lib/editLinks.ts` | The Edit workflow can upload an OTIO attachment after the MP4 on the same Version and link source media. Confirm whether Edit Review also needs link/timing metadata from Premiere. Do not inherit automatic Version deletion on partial failure. Reconcile each upload separately. |

**Local encode check** — FFmpeg 9.0.2 and ffprobe, synthetic 24-frame 24000/1001 ProRes clips, temporary files only. A 2560 × 1080 stereo master became 1920 × 810 with the original filter and stayed 2560 × 1080 without it. Both produced H.264 High yuv420p, AAC stereo, keyframes at 0, 10 and 20, and metadata before video data. A silent 720 × 1280 alpha source retained its dimensions and yielded a silent MP4. This confirmed the need for audio in the alpha master. These checks do not prove native Premiere output or Aquarium playback.

## Supplied AME presets

Inspected four XML files read-only. Source folders identify where these copies came from. No installed asset was modified. The new candidate is separate from Adobe preferences.

| Source under Adobe Media Encoder | XML evidence | Role |
| --- | --- | --- |
| `25.0/Presets/BUCK_Prores422HQ_Stereo.epr` | QuickTime `MooV`, codec `apch`, audio enabled, 48 kHz, two channels | Default 422 HQ master |
| `26.0/Presets/BUCK_Prores4444.epr` | QuickTime `MooV`, codec `ap4h`, depth setting 4, audio enabled, 48 kHz, two channels | 4444 master without alpha |
| `26.0/Presets/BUCK_Prores4444-Alpha.epr` | Same codec, depth setting 5, audio disabled | Source for audio-enabled alpha candidate |
| `26.0/Presets/H264 - 12Mbps - 320kbps -  CBR - SW.epr` | H.264 target 12 Mbps, AAC 320 kbps | Superseded by the FFmpeg decision |

**Alpha evidence** — the QuickTime system presets in AME 2026 and 2027 use depth values 4 and 5 respectively for Apple ProRes 4444 without and with alpha. These are exporter settings. The supplied two 4444 files differ only by name, ID, depth and audio enablement. The [stereo candidate](design/presets/BUCK_Prores4444-Alpha_Stereo.epr) changes the supplied alpha file's name and ID and enables its existing stereo settings. It matches the non-alpha XML after normalizing name, ID and depth. The candidate is uninstalled. Confirm import, transparency, stereo and dimensions in AME on both platforms.

**Geometry** — the masters store 1920 × 1080 and Match Source data. A stored default is insufficient proof of actual output at other sizes. Test non-HD, vertical and square media. Fail delivery on any unexpected scaling. FFmpeg should never compensate for a master that was rendered at the wrong size.

### Preset fingerprints

Use the hashes to compare proposed deployment copies with the files inspected. Re-exported or revised presets require a new comparison.

| Asset | Preset ID | SHA-256 |
| --- | --- | --- |
| 422 HQ | `4211b6b9-9df6-4617-b081-3a435b8c4c01` | `34d42d903cf99efa02238e3b33323218daca5fa6faf68ad983efc019f3c6846e` |
| 4444 | `f0fc4f1f-cebd-4441-87df-db10f7f7270e` | `cd6d04f3f0ba33488a364aab2aacde900fad018a15567a44dbf9e7200c201506` |
| 4444 alpha original | `2ceaf1bf-327f-4bb4-8a54-338d74c188d2` | `936a1bb29ea5c4ccd9b23256d77ba9bb13c9cf078e7d48b8d1361de7eceee3dd` |
| 4444 alpha stereo candidate | `ac10c481-f99a-45d7-a4c9-7f55f070f253` | `11e1edba151ad11a52bfb0a520411646d0a0a136ad4dfa97cead7e8f75854170` |
| H.264 | `8be36570-1059-4427-80d6-73891c623dc3` | `47e6de783258ae445cd725750361f24999c5da0d056eb51af9a8b90858452fe9` |

The existing 422 HQ name matcher omits the supplied `_Stereo` suffix. The preview lookup requires the old exact filename. Both need migration. The existing driver also enforces one shared master preset and tries to attach OTIO alongside MP4. See the [confirmed scope](ADOBE_DCC_PLAN.md#confirmed-scope) for the replacement behavior.

## What a publish currently does

| Responsibility | Current implementation and implications |
| --- | --- |
| Launch and identity | [Native allowlist](../native/src/environment.h) supplies daemon, bridge, software and project identifiers. [DesktopConnection](../src/connection/controller.ts) checks service/profile and the launcher. The production comes from launch context. Restarted Desktop ports or an already running Premiere process can leave stale context. |
| Selection and mapping | Refresh reads the Project panel selection. [Hierarchy traversal](../src/publisher/context.ts) obtains Edits, parent Group displayed as Creative and Tasks. Ambiguous groups are excluded. [Metadata](../src/publisher/metadata.ts) stores `Buck5CreativeKey`, `Buck5EditKey` and `Buck5TaskKey` on sequence project items. A mapping write failure currently permits session-only publishing. A trailing version token can prefill the version. |
| Destination | [Output allocation](../src/publisher/output.ts) checks folders plus numeric Aquarium Task Version names. Auto takes highest plus one. Explicit occupied numbers and duplicate target paths are blocked. This is a scan, with no cross-workstation reservation. The panel materializes destination folders before Desktop execution. |
| Desktop handoff | The panel probes the workfile and its ancestors for a resolvable `full_path`, retaining the true `source_path`. Desktop's `PublisherApp.tsx` resolves the template before its initial item refresh. A miss or timeout can leave no items. One workfile can contain multiple Edit Tasks, so a common workfile context cannot identify every sequence's publish target. |
| Validation and save | The Publisher reports `is_saved` false to request one save per batch attempt. [Host checks](../src/publisher/model.ts) bind project ID/path, sequence ID, dimensions, timebase and timing. These checks miss content-only edits with unchanged timing. [Dependency audit](../src/publisher/dependencies.ts) includes used audio/video, nested sequences and proxies. Effects, fonts, LUTs, MOGRT internals, every image-sequence member and symlink resolution are incomplete. |
| Output | For each enabled sequence the driver writes OTIO and queues MOV and MP4. Desktop completes the publishing phase before finalizing. Failure can leave earlier outputs or queued jobs in place. |
| Registration | [Registry](../src/publisher/registry.ts) posts MOV, MP4 and OTIO as separate Task PublishFiles under `<creative>_<edit>_<task>`. Candidate filetypes are `Edit Master`, `Edit Review` and `OpenTimelineIO`. The current version, extension, canonical path, comment and optional software ID travel with the record. Verify these labels with Loader consumers. |
| Review and version-up | After registration the driver tries to create a Task Version and attach MP4 and OTIO. Missing-route handling may skip these steps. The optional final batch row saves the highest matching workfile version plus one, preserving padding. It requires registered sequences and a supported versioned workfile under `Production/edits`. |
| Rehearsal | Saves the project and writes files while omitting Aquarium registrations. It can occupy real version directories. Its label should describe those side effects. |

The current local render pattern is defined in [paths.ts](../src/publisher/paths.ts). It is independent of the development-only template interceptor.

```text
<project>/Production/edits/render/<creative>/<edit>/<task>/ppro/<stem>/<stem>.<ext>
stem = <creative>_<edit>_<task>_v###
ext  = mov | mp4 | otio
```

## Release risks found in code

### 1. Aquarium requests disagree with both generated SDKs

An in-memory fetch fixture exercised the real [Aquarium adapter](../src/publisher/aquarium.ts) and the generated operations. No requests left the process. Compare [panel types](../packages/buck5-uxp-client/src/generated/types.gen.ts) with `buck5-client/src/buck-client/types.gen.ts` and `buck5-client-api/src/api/versions.ts`.

| Operation | Panel sends today | Declared contract and next check |
| --- | --- | --- |
| `POST /tasks/{task_id}/versions` | JSON with `versionName` and `description` | Both require `name`. Optional `filepaths` exists, but its server-side behavior needs a fixture before use. Verify the returned Version identity. |
| `POST /versions/{version_id}/upload` | JSON with `filepath` and `name` | Both specify multipart field `file` containing a Blob or File. Verify MP4 and OTIO filenames, MIME, size limits and response types. Large MP4s need a memory test in UXP before choosing direct or delegated upload. |
| `POST /tasks/{task_id}/publishfiles` | `softwareId` | The panel snapshot uses `softwareId` and the reference SDK declares `software_id`. Python converts to camel case. Pin the deployed schema and read back the recorded software before choosing. |

The panel's helper treats 404, 405 and even messages containing “not found” as unsupported routes. Missing resources can produce the same symptoms. The finish message and version-up check registration, so missing review media can appear successful. Only validation rows are locked within each sequence. Disabling preview can leave a MOV and OTIO eligible for registration. The configured queue start can also keep waiting for that omitted preview. Enforce required outputs in the driver as well as in Desktop's item tree.

### 2. Retry can have side effects

- [Journal](../src/publisher/journal.ts) stores acknowledged IDs in plugin data. It cannot identify a committed server write whose reply was lost. A read or parse failure becomes an empty record. A failed write can leave cached state ahead of disk. Task/path keys also survive replacement of the file at the same path.
- The initial folder scan can block an explicit retry of an occupied version or advance Auto to a different one. A reopened run needs recovery by original identity before allocation. AME submission state and render listeners are in memory.
- [Render monitoring](../src/publisher/render-events.ts) listens for completion by path. Old completions, canceled jobs, partial files on a paused share and path reuse require explicit tests. A stable byte count is insufficient release evidence.
- Overwrite can delete an existing output just before a replacement is attempted. Occupied versions may already be rejected earlier in planning. This combination needs one policy across planning, execution and recovery.
- The project root can be overridden for dependency checks. Bind production to the launch project and approved aliases. Preserve UXP file grants separately from paths sent to the API.

### 3. Cross-repository contracts

| Area | Source evidence | Adobe consequence |
| --- | --- | --- |
| Python bridge | `pipeline-buck5/buck5-bridge/buck5_bridge/tools_bridge.py`, `maya/b5_maya/bridge.py` and `nuke/b5_nuke/bridge.py` | Python keeps a launcher and routes host callbacks onto the DCC main thread. Keep Adobe mutations serialized and tied to the owning project and session. |
| Publisher | `buck5-apps/buck5_apps/publisher/{mixins,collector,plugin}.py` and both hosts' `publisher/publisher.py` | Python separates host context, filename, dirty-state and save from ordered plugin collection, parent/child items, callbacks and actions. Use typed collectors and phase handlers for sequences and compositions. Separately installed studio plugins and their policy are not established by these wrappers. |
| Desktop | `buck5-desktop/src/routes/tools/components/{ToolsHost,InternalToolPlugin}.tsx`, `src/shared/libs/tools.ts`, `buck5-tools-sdk/src/components/{ToolBase,DriverBase}.tsx` | Desktop opens a Tool window by ID and lazy-loads the dialog. Adobe serves the driver. Keep Desktop authentication and local reverse proxy. The iframe plugin protocol is separate. |
| Bridge | `buck5-bridge/src/lib/websocket-bridge.ts` and [panel session](../src/connection/bridge.ts) | The panel imports the bridge message type and owns dispatch. The shared runtime switches handlers after WELCOME. Preserve one dispatcher, feature checks, addressed replies, isolated rooms and disposal. Test a published bridge adapter before replacing the existing implementation. |
| Phase executor | `buck5-tools-publisher/src/components/{PublisherApp,PublisherOverview,PublisherExecutor}.tsx` | Validate-only runs validation. Full order is setup → validating → publishing → finalizing → reverse cleanup. The executor skips subsequent publishing/finalizing work on failure, retains setup/validation/cleanup, and passes context forward. Retry calls save and restarts phases without checking the returned boolean there. Protect side effects inside the driver. |
| Open/New/Save | `buck5-apps/buck5_apps/workfiles/mixins.py` and `{maya/b5_maya,nuke/b5_nuke}/workfiles/{opendialog,savedialog}.py` | Maya offers Asset/Shot options and reference handling. Nuke Studio explicitly maps Edit to `nuke_studio_projectfile` for Open. Use this as an entity-specific pattern. [Premiere workfiles](../src/workfiles/driver.ts) still advertise Shot → `ae_shot_workfile` with `.prproj`. Open treats an existing project conservatively as unsaved. Preserve New → SaveDialog, blank/template creation, grants and binding checks. |
| Editorial browser | `buck5-tools-sdk/src/lib/item-trees.ts`, `buck5-tools-opendialog/src/components/FileView.tsx`, `buck5-tools-savedialog/src/components/SaveForm.tsx`, `buck5-tools-loaderdialog/src/components/PublishBrowserContext.tsx` | Trees expose Assets, Shots and My Tasks. Open and Loader parent assumptions include Asset and Shot. Prove Edit task browsing, template resolution and scanning together. Open uses a timed request and closes on fulfillment. Save can show a success toast after a failure. These are Desktop follow-ups. |
| Load | Python `LoaderDialog` builds actions from registered publish types. Maya advertises Asset/Shot and Nuke Shot. `buck5-tools-loaderdialog/src/components/LoaderDialogBrowser.tsx` queues loads and remaps some site paths. | The panel launcher lacks LoaderDialog. Desktop sends `filepath`, `publish_type`, `load_action` and potentially `entity_type: 'Unknown'`. Validate the actual publish, action and destination. Return a verified boolean per item. |
| Adjacent tools | `buck5-tools-exportsmanager`, `buck5-tools-breakdown`, `buck5-tools-buckblast` and the corresponding Python mixins | Collection management, dependency updates and review tools have separate contracts. Reuse stable IDs and dependency results. Keep relink, removal, collection management and farm operations outside initial Publish/Open/Save/Load scope. |

## UI and packaging evidence

The Svelte reference uses compact surfaces, restrained separators, small radii and blue active controls in `src/js/{variables,index}.scss`. See `src/js/components/{ButtonGroup,Toggle}` and `src/js/main/Export/ExportContainer.svelte` for choices filtered by host. `src/js/api/exporter/exporters-default.ts` distinguishes Premiere `BUCK_Prores422HQ.epr` from AE `BUCK | Prores 422hq`. Its AE render queue helpers are ExtendScript examples. They do not demonstrate equivalent UXP APIs.

The current [assignment table](../src/client/SequenceAssignments.tsx) requires 760 px in a [preferred 320 px dock](../uxp.config.ts). [App CSS](../src/client/App.css) already accounts for UXP flex constraints. Preserve the Solid renderer and semantic colors from the BUCK5 theme, with narrow layout as the baseline.

The workspace guide calls for Bun, TypeScript 6, Solid 1, Vite apps, tsdown libraries and Tailwind 4. The panel currently uses TypeScript 5.9, registry bridge and theme 0.14.5, generated theme tokens and a workspace UXP client. The guide pins client 0.13.17 with plugin SDK 0.14.5. Confirm peer and runtime compatibility before migration. The local package checkouts have different versions from the starter. [Vite](../vite.config.ts) emits a v6 hybrid manifest for Premiere 26.2 despite the source config saying 25.6. The current example plugin ID, local Mac binaries and zip packaging do not establish installability or Windows support.

## Reproducible baseline

| Offline check in the panel checkout | Result |
| --- | --- |
| `bun run typecheck` | Passed |
| Vite production and browser builds | Passed. A temporary production build passed `validateBuild` with the existing Mac arm64 and x64 add-ons. The browser build ran in memory. Neither replaced the working `dist` folder. No native binaries were rebuilt. |
| `bun test` | 134 passed across 23 files, 1,972 assertions. The first sandbox run blocked nine loopback fixtures. The rerun with local listeners enabled passed. |
| `bun run lint` | Four pre-existing formatting failures in `src/client/SequenceAssignments.tsx` and `tests/{edit-hierarchy,publisher-output,publisher-plan}.test.ts`. No auto-fix applied. |
| `bun run compare:client -- ../buck5/packages/buck5-client/src/buck-client` | Fails on an absent SDK operation. 197 panel operations versus 186 reference operations. A separate in-memory comparison using the same capture logic confirmed matching fixture requests for 184 shared operations, 13 panel-only and 2 reference-only. 24 shared type declarations differed after normalization. This compares generic request serialization, not valid business payloads. |
| Native and server | Historical project notes describe Premiere 26.5 checks. This audit did not retest an installed plugin, a batch render, a live daemon, After Effects or artist acceptance. |

The next work should use this baseline and the [release gates](ADOBE_DCC_PLAN.md). Retain earlier evidence with its date and host build.
