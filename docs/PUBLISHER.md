# Publisher history

**Current workflow** — follow the [Publish pilot guide](PUBLISH_PILOT.md). The dated notes below describe prior versions. Rehearsal currently produces MOV and OTIO. Production also makes an MP4 with FFmpeg and requires both Version attachments.

# Publisher: sequence preview and test export

## Production publish — 2026-12-07

The Publisher card has a **Rehearsal / Publish to Aquarium** choice. Rehearsal is unchanged: local OTIO, MOV and MP4, no Aquarium writes. Publish to Aquarium follows the Python Nuke/Maya publisher (`pipeline-buck5`, `buck5_apps.publisher`): Desktop runs the phases, and the panel answers each `publish` request.

Steps per sequence (`src/publisher/publisher.ts`). Desktop runs every item phase by phase, so all sequences queue their renders before any of them waits:

| Phase | Step | What happens |
| --- | --- | --- |
| validating | selection, dependencies, destination | As in the rehearsal. Existing outputs fail unless Desktop's **Overwrite** is ticked; with it, they are deleted just before export. |
| publishing | otio, ame, preview | OTIO export, then MOV and MP4 queued in Media Encoder. |
| finalizing | render | Waits until Media Encoder reports each file complete, or its size stops changing for 30 s (polled every 5 s, gives up after 4 h). |
| finalizing | register | `POST /tasks/{task}/publishfiles?group=<creative>_<edit>_<task>` once each for MOV, MP4 and OTIO at their render paths, with the version, `BUCK_SOFTWARE_ID` and Desktop's comment. |
| finalizing | version | `POST /tasks/{task}/versions`, then `POST /versions/{id}/upload` for the MP4 and OTIO. Reported **skipped** while the daemon answers 404 (no route yet); the PublishFiles stay registered. |
| finalizing | finish | Summary. |
| finalizing | Workfile — Save next version | One row for the batch, run last: Save As `<name>_v<N+1>.prproj` in the workfile folder, like Nuke's version-up. Untick it in Desktop to stay on the current version. Only workfiles under `Production/edits` are supported. |

**Recovery record.** Every created PublishFile, Version and upload is recorded in the plugin data folder (`publish-journal.json`). A Desktop Retry, or a new Publisher session for the same files, skips anything already recorded. A partial registration failure lists what succeeded and what to retry.

**Desktop protocol.**
- `configuration` turns on comments (Publish mode only). Thumbnails stay off because the PublishFile schema has no thumbnail field.
- `run_action` handles **Open render folder** on each sequence row. This needs the manifest `launchProcess` permission (`extensions: [""]`), so unload and load the plugin again after updating.
- `has_filename` and `run_action` answer `{value:false}` on failure instead of closing the room.
- Run state stays in the panel. A context sent back by Desktop is never trusted to skip a step; only `publishComment` and `overwriteFlag` are read from it.

### Shared conventions (Premiere now, Resolve later)

| Item | Value |
| --- | --- |
| Render folder | `Production/edits/render/<creative>/<edit>/<task>/<app>/<creative>_<edit>_<task>_v###/` |
| Workfile | `Production/edits/work/<app>/<task>/<project>_<task>_v###.<ext>` |
| App shortname | `ppro` (Premiere) |
| PublishFile group | `<creative>_<edit>_<task>` |
| Filetypes (to confirm) | MOV `Edit Master`, MP4 `Edit Review`, OTIO `OpenTimelineIO` (`src/publisher/registry.ts`) |
| Version | Highest of the render folders and the Task's Aquarium Versions, +1; shared by all three files |

The server has no `edits_render` or `edits_work_task` template yet, so both paths are built in the panel. Desktop still receives the nearest template-resolvable folder as `full_path`, plus the explicit `workfileContext` from sequence metadata.

## Current selection behavior — 2026-09-15

The render mapping (since 2026-11-12) is `/buck/work/current/{Project}/Production/edits/render/{Creative}/{Edit}/{Task}/ppro/{Creative}_{Edit}_{Task}_v###/{Creative}_{Edit}_{Task}_v###.{ext}`, built locally in `src/publisher/paths.ts`. The Creative is the Aquarium Group under Edits that holds the Edit; each sequence stores its Creative, Edit and Task keys in Premiere project metadata (`Buck5CreativeKey`, `Buck5EditKey`, `Buck5TaskKey`). Versions continue past both existing version folders and the Task's Aquarium Versions. The platform's mount prefix is retained.

Production is read-only from `BUCK_PROJECT`; its key comes from `BUCK_PROJECT_ID` (also accepts `BUCK5_PROJECT_ID`). Missing launch metadata blocks Publisher context selection with a relaunch message. The source workfile cannot override the launch production.

The BUCK seq. dropdown has been removed. Publisher no longer loads or validates Aquarium sequences. The Premiere Timeline dropdown still selects the native sequence to export. Edit replaces Shot and lists project-level Edits using `POST /advanced/traverse/{projectId}` with `# -($Child, 2)> item.type == 'Edit' VIEW item`. Tasks load from the selected Edit using the existing Desktop helper query `# -()> 0,0 $Task VIEW item`. Changing Edit clears Task and any resolved output. Refresh reloads the lists and retains only selections that still exist.

Before export/preview, validation checks that the Edit belongs to the launch production and that the Task belongs to the Edit. Desktop receives a real `edit` context entry. Until an Edit render template is available, `dcc_shot_movie_render` receives the Edit name in its legacy `shot` token and `Edit_Task` in `output`. The legacy formatter receives a fixed `sequence: 'edits'` compatibility token, whose directory is removed from the resolved path; it never requires a selected Aquarium sequence. The panel keeps the API-derived render location and sets the final parent folder and filename to `Edit_Task_v###/Edit_Task_v###.{ext}`. Naming uses underscores and a zero-padded version (minimum three digits); the Premiere timeline name is not used. The adjacent OTIO shares the video basename. Characters invalid in cross-platform filenames are replaced with underscores. Open/Save retains its existing Shot mapping.

The media root defaults to `/buck/work/current/{BUCK_PROJECT}` on macOS/Linux and `\\buck\work\current\{BUCK_PROJECT}` on Windows. Only existing folders are opened automatically; the media-root picker remains available if access fails. No recurring API/bridge polling is introduced.

Validation: mocked API tests cover project scoping, Edit/task queries, invalid and empty lists, context validation, template compatibility, and bridge Edit identity. Native environment/SDK ABI tests cover the project-ID alias. Real Edit data and selection should be checked in Premiere after reloading the Hybrid plugin.

The dated notes below retain the earlier implementation history; the selection behavior above supersedes their Shot-selection instructions.

**Batch update:** The user confirmed successful single-sequence rehearsal publishing. [Premiere rehearsal](PUBLISHER_REHEARSAL.md#multiple-sequences) now supports a searchable selection of sequences, one project save per Publish attempt, separate Desktop groups and per-sequence MOV/OTIO/queue state. Native batch acceptance remains to be performed; Aquarium steps remain explicitly skipped.

**2026-09-14:** A separate [Premiere rehearsal](PUBLISHER_REHEARSAL.md) now implements Desktop-driven media-path checks, local OTIO export, and MOV submission to Media Encoder without Shot/Edit context. Aquarium steps explicitly return skipped in that test mode. The production workflow and full dependency coverage remain pending; the original preview described below is retained.

The first Publisher increment is implemented. It provides sequence selection, BUCK Shot/task context, export preset/range selection, a local test export, and a dedicated Desktop Publisher preview. It does not register publish records, allocate publish versions, copy a project snapshot, or submit to a farm.

## Required publishing workflow — user specification

The user confirmed a successful native test export. The production workflow is now defined in this order, independently for each selected sequence:

1. **Validate dependencies.** Every external dependency of the sequence must be within the selected production's folder on the server. Traverse referenced video/audio and nested sequences; account for proxies and image sequences. Offline, outside-root, or uninspectable dependencies block the run and must be listed with an actionable reason. This validation does not silently copy or relink media. Special sources (Dynamic Link, MOGRTs, effect/LUT assets, generated media, multicam) need an explicit coverage policy and native verification before claiming complete dependency validation. Keep the accepted pipeline mount/grant identity; do not equate unrelated mounts by basename.
2. **Create the Aquarium publish file.** Use the final video destination, version, task and agreed publish metadata. Retain the returned Aquarium record ID for every remaining step. Publish path recipe, filetype/group values, and failure/status metadata must be confirmed against the production backend; the generic CreatePublishFile schema alone does not define these policies.
3. **Export OTIO and upload it to Aquarium.** The OTIO is mandatory and remains beside the planned video, with exactly the same basename: `DEV010_previs_v002.mov` and `DEV010_previs_v002.otio`. Use Premiere's native `ProjectConverter.exportAsOpenTimelineIO`, verify the sidecar, then upload/associate it with the Aquarium publish. A failed export or upload stops this run before Media Encoder submission. The supplied OpenAPI has no OTIO/general attachment upload endpoint; only thumbnail multipart upload is described. The correct attachment API contract is required. Native OTIO export requires Premiere 26.2+, so gate this capability on older hosts. The native method accepts no range argument: define full-timeline versus trimmed OTIO semantics before supporting partial-range publishing.
4. **Send the sequence to Media Encoder.** Submit only after record creation and OTIO upload succeed. Use the same final video path/version and chosen preset/range. Report submission as queued, not rendered. Completion, cancellation and failure must be tracked separately from queue acceptance.

The record is deliberately created before export/submission, per the user's requested order. A failed later step must retain its record ID and expose the failed step; do not automatically create another record or enqueue the same job again on retry. A durable run journal and an explicit backend-supported recovery/status policy are needed before enabling registration. Do not assume the API supports a pending/failed status field or atomic version allocation without confirming it.

This specification supersedes the earlier suggestion to register only after rendering and does not add a `.prproj` snapshot requirement. It is recorded, not yet implemented: the current Test export button still performs the previously accepted direct video-only test. Until the OTIO upload and publish metadata contracts are confirmed, production publishing remains disabled.

References: [Premiere ProjectConverter](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/projectconverter/); local client operations `postTasksByTaskIdPublishfiles` and `postAdvancedItemsByKeyThumbnail` in `packages/buck5-uxp-client/src/generated/sdk.gen.ts`.

## Aquarium Edit context — confirmed 2026-09-14

An **Edit is a distinct Aquarium type**, not a Shot or a Premiere sequence. The user confirmed this hierarchy:

```text
Project → Group named "Edits" → Edit → Task → Version → Media (.mp4)
```

This replaces the provisional Shot context for the planned Premiere editing workflow, including Open, New, Save As, and Publisher. The delivered UI still uses Shot context; this section describes the next implementation, not current runtime behavior.

The supplied Edit listing query is:

```json
{
  "query": "# -($Child, 2)> item.type == 'Edit' VIEW item"
}
```

Use the existing generated `postAdvancedTraverseByKey` operation (`POST /advanced/traverse/{key}`) with the selected Aquarium project key and that body. Project scoping follows the supplied two-level hierarchy and must be verified against a real read-only response. Retain the Edit's Aquarium key and validate membership under that project's actual `Edits` Group; do not rely on its name alone. Missing or ambiguous groups need explicit handling. Names populate path placeholders; keys identify entities and relationships.

The advanced transport is already available in `@buck5/uxp-client`; dedicated typed Edit endpoints are not required to begin. Add application-level Edit helpers and response validation without changing generated API files or bypassing Desktop's authenticated proxy. The existing BUCK5 `getItemTasks` helper uses an advanced traversal rooted at an item, providing a starting point for retrieving an Edit's Tasks; verify direct parentage and actual response shape before using that context for writes.

Create a new Edit with an **append query rooted at the resolved Edits Group**, as specified by the user. No append payload or working example was found in the supplied OpenAPI or inspected package sources. Obtain the exact query/payload and required fields before implementing creation; do not invent graph edges or assume appending an Edit also creates Tasks. Resolve uncertain write outcomes before retrying to avoid duplicate Edits.

Implementation consequences:

- Replace `Project → Sequence → Shot → Task` selection with `Project → Edit → Task`; keep Premiere timeline selection separate and bind each export to its chosen Edit/Task keys.
- Extend Desktop Open/Save browsing and settings for `Edit`, together with the shared local Premiere template provider. Replacing only the `template_mapping` key is insufficient.
- Resolve local workfile paths into `Project / Edits Group / Edit / Task` context and verify ancestry. Do not pass Edit paths to the AE template resolver or reinterpret them as Shot paths.
- Aquarium registration must produce the specified `Task → Version → Media` structure. The generic task publish-file endpoint is not yet proven to create that structure for an Edit Task; confirm its behavior or use the appropriate advanced creation operations. Step 2 of the required publishing workflow retains its order, but its exact registration operation remains unresolved.
- Keep the planned `.mov` and adjacent `.otio` disk outputs. The newly specified Aquarium `.mp4` Media introduces a separate format/association question: establish whether Aquarium generates review MP4, expects an uploaded MP4, or stores a reference. No transcoding or extra export is implied yet. OTIO attachment placement and upload transport also remain to be confirmed.

## Try it in Premiere

1. Connect to BUCK5 Desktop and find **Publisher · export preview** below Workfiles.
2. Use **Refresh sequences** and select a Premiere **Timeline**. The active timeline is preselected. Sequence identity uses its GUID, not its name.
3. Confirm the launch **Production**, then select **Edit → Task**. BUCK sequence here is the Aquarium hierarchy, separate from the Premiere timeline.
4. Choose **Full sequence** or **Sequence In / Out**. Set both In/Out points in Premiere first when using that range, then refresh. Unset, reversed, empty, or out-of-bounds ranges are rejected. Dimensions, frame rate, frame count, and duration describe the source; the `.epr` preset determines encoded output settings.
5. **Choose preset** selects an Adobe `.epr` file. Use an existing single-file video preset for the first acceptance test. Click **Resolve output path** to call `POST /templates/format` with the project, BUCK sequence, Shot, task, Premiere sequence name, software, network share, extension and wildcard version. The panel scans the formatted parent folder, chooses the next numeric version, formats the concrete path, and grants its destination folder through UXP. **Choose test folder** remains available for local rehearsal when a manual destination is needed.
6. Click **Test export**. It calls Premiere's immediate encoder with the selected sequence, preset, range, and the exact BUCK5-formatted filename/version. Review the resulting video and confirm its duration/audio before proceeding toward publishing. Cancel an active render through Premiere.
7. **Inspect in Desktop** opens the real Publisher window with the selected sequence and settings. Select its **Validate selection** action. The normal Desktop Publish/Retry flow is intentionally unable to save or register anything in this increment; the panel explains that test export happens in Premiere.

The plugin does not choose an export codec on your behalf, infer Shot context from a timeline name, save the current project automatically, or modify In/Out points. Workfile saving remains the explicit Open/Save workflow. Preset and test-folder choices last for this connected panel session and must be picked again after reloading.

## What is checked

- Active project GUID/path and selected sequence GUID are bound to each request.
- Sequence timing, timebase, and dimensions are rechecked before native export. Settings/range changes require refreshing Publisher; content-only timeline edits with unchanged timing are not fingerprinted, so avoid editing while exporting.
- The selected task's actual API ancestry must match the selected production, sequence, and Shot. Context selection itself creates no API records.
- The preset must be a nonempty `.epr`. Premiere supplies its output extension.
- The chosen output folder's entries are checked before a unique filename is passed to Premiere. Existing destinations are never intentionally overwritten. This check is not a distributed filesystem reservation.
- Only one test export runs at a time, even across panel disconnect/remount. Closing/disconnecting before dispatch prevents a new export; an export already executing in Premiere continues under Premiere's control.
- A false native response or missing/empty file is reported as a failure/unverified result. A true native response plus nonempty output is reported precisely as that, not as successful publish registration. Video completeness, decode validity, audio and frame accuracy still need acceptance testing. There is no AME event/job tracker yet.

## Desktop integration

`DesktopConnection.launchTool('Publisher', ...)` creates an isolated bridge room. The driver handles `configuration`, `context`, `is_saved`, `has_filename`, `save_file`, `publish_items`, `publish` and `run_action`; see [Production publish](#production-publish--2026-12-07). The earlier notes in this section (empty `full_path`, `save_file` returning false, validating-only phases) describe the first preview and are superseded.

## Evidence

- 33 tests / 890 assertions pass, including the emitted UXP panel's preset/folder selection and test-export controls using mocked native modules, range validation, project/sequence switches, export failure, disposal, concurrency, task ancestry, and prohibited publishing phases.
- Native read-only inspection in Premiere Pro 26.5 on macOS discovered 145 sequences and read dimensions/timebase/In/Out/end values. The inspected active sequence was 3120 × 1350, 30 fps, 1059 frames / 35.3 seconds.
- Actual BUCK5 API calls resolved the current workfile to POST_SANDBOX / Sandbox / DEV010 / Previs and returned the available sequences, Shots and tasks.
- Premiere read the installed `HDV720.epr` preset and returned the `mpeg` extension. This was an API compatibility check, not the selected production preset.
- The actual Desktop Publisher requested `configuration`, `context`, and `publish_items` through its own room. That diagnostic closed the window afterward and rendered nothing. See [publisher-evidence.json](publisher-evidence.json).
- The user confirmed the native test export was successful. Cancellation, long-export behavior, both range modes, and detailed audio/frame accuracy were not individually reported and remain acceptance checks. The assistant performed no render or production publish.

## Next implementation increment

### Temporary Premiere templates — requested layout

The requested layout applies to Open, New, Save As, and Publisher. It is a specification only; the active workfile mapping remains `ae_shot_workfile` until local template support is implemented in both the panel and Desktop.

User-supplied render pattern:
```text
{project}/edits/{edit}/{task}/ppro/{task}/render/{edit}_{task}_version/{edit}_{task}_version.{ext}
```

User-supplied workfile pattern:
```text
{project}/edits/{edit}/{task}/ppro/{task}/work/*{edit}*{task}_version.{ext}
```

The user also requested a separate `publish` folder alongside `work` and `render`:
```text
{project}/edits/{edit}/{task}/ppro/{task}/publish/{edit}_{task}_{version}/{edit}_{task}_v001.mov
```

Interpret the filename's `v001` as an example of the same `{version}` used in its parent directory, not a fixed filename. The normalized publish pattern is:
```text
{project}/edits/{edit}/{task}/ppro/{task}/publish/{edit}_{task}_{version}/{edit}_{task}_{version}.{ext}
```
Here `{version}` includes the `v` prefix (proposed format `v001`), and `{ext}` is `mov` or `otio`, preserving the mandatory sidecar beside every sequence video export. This adds a destination pattern; it does not yet define whether rendering goes directly into `publish` or whether files are promoted from `render`. No copy, move, or separate version-allocation behavior is implied.

For Edit render discovery, version folders are matched against `{Edit}_{Task}_v*`. The final parent folder and filename use `{Edit}_{Task}_v###` with a concrete version; no wildcard is written to disk.

Preserve both `{task}` directory segments. Video (`mov`) and OTIO (`otio`) must share their destination directory and basename. Premiere workfiles use `.prproj`; the user's `.ppro` description refers to these project files.

`{edit}` is the name of the distinct Aquarium Edit under the project's `Edits` Group; see the confirmed context contract above. The current panel still supports Shot context and needs the described migration. Also settle whether the workfile asterisks are formatting or intentional scan wildcards, how `version` is formatted (proposed `v001`), and whether `{project}` denotes the absolute server project root. Wildcards may be used for discovery but cannot become a concrete save destination.

Implement the dependency validator and paired video/OTIO naming, confirm the OTIO attachment route and publish metadata/path policy, then implement the ordered registration → OTIO export/upload → AME submission workflow above. Native OTIO correctness and dependency coverage require artist acceptance in Premiere. Add durable record/job recovery before enabling retries; project snapshots remain a separate decision.

References: [Sequence](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/sequence/), [EncoderManager](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/encodermanager/), [Adobe export example](https://github.com/AdobeDocs/uxp-premiere-pro-samples/blob/main/sample-panels/premiere-api/src/export.ts), [Adobe export events example](https://github.com/AdobeDocs/uxp-premiere-pro-samples/blob/main/sample-panels/premiere-api/src/eventManager.ts).
