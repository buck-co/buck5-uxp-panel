# Premiere Publisher rehearsal

For the current MOV and OTIO rehearsal, follow [Desktop Publisher steps](Publishing-steps.md) and the [pilot guide](PUBLISH_PILOT.md). The earlier workflow below is retained for reference.

## Development pacing and step selection

`bun run dev` pauses one second before each Publisher step. Restart the watcher after changing this build setting (it reloads the plugin itself), then reopen Publisher:

```sh
BUCK5_PUBLISHER_STEP_DELAY_MS=2000 bun run dev
```

Set the delay to `0` to disable it; the supported range is 0–10000 milliseconds. Regular non-watch hybrid and production builds have no artificial delay. Closing Publisher during a pause prevents that step from executing. Batch steps use the same pacing.

Publisher's step checkboxes can disable publishing and final reporting steps. Validation prerequisites stay locked. For an OTIO-only rehearsal, disable Media Encoder submission. If OTIO export is disabled while Media Encoder is enabled, submission fails unless this session already has a verified OTIO. The final report is skipped when no queue submission was confirmed. Aquarium placeholder steps remain skipped even when selected. This does not enable file overwrites; existing collision and retry protections remain active.

This increment exercises the existing Desktop Publisher with real Premiere-side validation, OTIO export, and Media Encoder submission. It is a local test workflow. Aquarium Version creation and OTIO upload are explicitly skipped while their Desktop contracts are pending. It does not use Shot/Edit context or allocate production versions.

The user confirmed on 2026-09-14 that the single-sequence test passed and Publisher completed successfully. The workflow now also accepts a selection of sequences from the same Premiere project; native batch acceptance is the next test.

## Multiple sequences

Enable **Publish multiple sequences** in the Premiere rehearsal section. The current Timeline is initially checked. Use **Find** to filter names and tick the other sequences to export. Filtering does not clear hidden selections. Duplicate names display a GUID suffix and retain distinct identities. **Clear sequence selection** empties the batch and disables launch until at least one sequence is chosen. Turning multiple mode off restores the single Timeline workflow.

All selected sequences share the chosen MOV preset, media root, output folder and Full sequence range. Desktop receives one root group with eight steps per sequence, in selection order. The source project is saved once for each Desktop Publish attempt. Every sequence retains separate OTIO verification, filenames, Media Encoder submission state, and retry guards. The bridge preserves all sequence results in `premiereRehearsals`, keyed by sequence GUID, while `premiereRehearsal` contains the most recent individual reply for compatibility.

Desktop validates every group before the publishing phase, then runs each sequence's publishing steps sequentially. A validation failure blocks batch exports. A publishing failure stops later publishing steps according to Desktop's existing executor behavior; jobs already accepted by Media Encoder remain queued/running. Retrying within the same window does not duplicate those jobs. There is no automatic rollback of an already queued export. The existing restart/recovery limits below still apply.

Each sequence gets its own uniquely named MOV/OTIO pair, even when sequence names are identical. Files use the existing rehearsal test names; production template/version allocation is still pending. A project switch resets the panel's batch selection. Refresh preserves selections in the same project, and missing sequences block launch until the selection is corrected. Reopen Desktop after changing selections or shared settings.

Verification: 52 tests / 1082 assertions pass, including a two-sequence selection through the emitted UXP panel and local WebSocket bridge, independent OTIO failures, shared-context preservation, one source save, and duplicate-job prevention. The real Desktop Publisher requested configuration/context/items and received two root groups from Premiere; the new multiple-sequence control is present in the loaded native panel. The diagnostic disabled save/publish requests and exported nothing. See [batch-rehearsal-evidence.json](batch-rehearsal-evidence.json). A real batch export remains the artist acceptance check.

**Path mapping update:** Publisher and Open/Save share the confirmed `/System/Volumes/Data/buck` → `/buck` mapping. The selected and mapped media roots are shown in validation diagnostics. Reopen an existing Desktop rehearsal after changing its root. See [PATH_MAPPING.md](PATH_MAPPING.md).

## Run it

1. Reload the panel in UXP Developer Tools and connect to BUCK5 Desktop. Open a saved Premiere project, refresh sequences, and select the **Timeline** to test, or enable **Publish multiple sequences** as described above.
2. Choose **Full sequence**, an existing **MOV `.epr` preset**, and a **test folder**. These controls are shared with the older export preview. The Shot/task fields are not required for rehearsal.
3. Choose **media root**, selecting the actual server project folder whose media is allowed. Keep the same mount as the media paths (for example `/buck/work/current/POST_SANDBOX`, not a different SMB mount). This manually selected folder is the rehearsal boundary; its association with an Aquarium project is not verified yet.
4. Click **Rehearse in Desktop**. The window captures the selected project, timeline, preset, folders and full range. Reopen it after changing those choices.
5. Click Desktop **Validate**. This reads the project and media paths; it does not save, export, create Aquarium records, or queue anything. Review any offending paths. Complete production dependency validation remains pending even if these checks pass.
6. When ready, click Desktop **Publish** in this explicitly labelled local rehearsal window. Desktop first asks the driver to save the current project in place, then runs the checks and local export steps below. The OTIO and queued MOV use a unique test basename, independent of the proposed production templates.
7. Review the OTIO and the Media Encoder job/output. Submission success is not render completion. Media Encoder may start queued jobs according to its own settings. Cancel through Premiere/Media Encoder if needed.

## Desktop step mapping

| Desktop phase | Step | Behavior |
| --- | --- | --- |
| validating | Timeline and capabilities | Check the bound project/sequence, range and settings; require native OTIO and installed AME. |
| validating | Media/proxy paths | Traverse audio/video clips and nested timelines; list offline, unresolved, outside-root, unsupported or uninspectable sources. |
| validating | Preset and destinations | Require a nonempty MOV preset, a readable selected folder, and available matching MOV/OTIO names. Actual write access is proven by OTIO export. |
| publishing | Aquarium Version | Return `skipped`, with a clear explanation. |
| publishing | Local OTIO | Recheck prerequisites, export the full timeline and verify a nonempty JSON OTIO Timeline document. This does not prove timeline interchange fidelity. |
| publishing | Aquarium OTIO upload | Return `skipped`, with a clear explanation. |
| publishing | Media Encoder | Recheck media paths and OTIO, then submit MOV with `QUEUE_TO_AME`. |
| finalizing | Report | Report local paths and queue acceptance; explicitly retain skipped Aquarium steps. |

Each request uses the normal `publish_request` / `publish_response` bridge messages. Responses preserve Desktop's accumulated context and add `premiereRehearsal` results and paths. The driver keeps its own state; it does not trust an incoming context flag as proof that saving, validation, or OTIO export occurred. Unknown item/phase combinations fail. Closing the room prevents subsequent dispatches.

The source is saved only when Desktop requests it for Publish. Validation does not claim the source is already saved. `save_file` failures return false so Desktop stops before execution. A process-wide lock serializes rehearsal steps and the older immediate test-export operation; concurrent requests fail rather than overlap. Workfile operations are separately bound, so avoid switching/saving/editing the source while a rehearsal runs.

## Dependency coverage and limits

The scan starts at the selected Premiere timeline GUID and follows its track items and referenced nested sequences. It does not enumerate project-bin media or unrelated timelines. An audio clip can reference an MP4/MOV whose video is absent from the timeline; that file remains an audio dependency. Path errors now include the referring sequence, audio/video track number and name, and timeline clip name. Shared source files retain all discovered track references when deduplicated.

On 2026-09-14, read-only native inspection located the flagged `VW_6240x2700_GENERIC_Sneaky.mp4` on **Audio 1** of `Bamboo_Crater_Lake_DEV`, from sequence start through its 35.3-second duration. The track was unmuted and the clip enabled. It was included through that timeline reference, not merely because it existed in the project bin. See [timeline-dependency-evidence.json](timeline-dependency-evidence.json). No source or timeline was changed.

A subsequent read during that task found the same Audio 1 reference pointing to `POST_SANDBOX/Production/Edits/ppro/render/edit/VW_6240x2700_GENERIC_Sneaky.mp4`; all seven media paths then passed the POST_SANDBOX root audit. The assistant performed no relink. The initial and later observations are both retained in the evidence file.

The scanner inspects all audio/video clip items, including disabled clips and muted tracks, plus nested sequences and attached proxy paths. It checks Premiere's offline state for source media and compares normalized absolute paths against the selected folder with a directory boundary. It preserves case and mount identity, apart from the macOS `/System/Volumes/Data` prefix. It does not resolve filesystem symlinks or check every physical media/proxy file. Generated adjustment layers are omitted from the external-media list; their effects are not audited. Multicam/merged sources block the rehearsal. Other sources without a usable absolute media path or accessible metadata are reported as unresolved/uninspectable.

Effects, LUTs, fonts, MOGRT internals, image-sequence members, caption resources, and deeper generated-source dependencies are not fully inspected. A passing media-path check is deliberately not called complete dependency validation. Production publishing remains disabled until coverage and the Aquarium contracts are resolved.

Full sequence is required because [Premiere's native OTIO exporter](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/projectconverter/) has no In/Out-range parameter and requires 26.2+. [Media Encoder submission](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/encodermanager/) uses the chosen preset and full sequence. OTIO export does not change timeline In/Out points.

## Retry and acceptance

Within one rehearsal window, verified OTIO may be reused but never automatically overwritten after an uncertain/failed export. A confirmed queue request is not submitted twice. A thrown/false queue response blocks automatic retry and directs the artist to inspect Media Encoder. No run state is persisted across panel restarts or new rehearsal windows; inspect existing jobs before opening another test. Unique test filenames reduce accidental collisions, but there is no distributed reservation or persistent job tracker in this increment. Existing outputs are retained on failure.

Native read-only checks on 2026-09-14 confirmed OTIO capability, installed AME, and successful media enumeration in the active Premiere session. The real Desktop tool requested `configuration`, `context`, and `publish_items` from the new rehearsal driver. That diagnostic disabled mutation requests and closed its window afterward. The native scan found source media in both POST_SANDBOX and BAMBOO_CRATER_LAKE_APLCA-L0140, so a POST_SANDBOX-only check should flag the latter clip.

Automated coverage exercises ordered requests and context preservation, explicit Aquarium skips, paired filenames, failed saves, missing/empty/invalid OTIO, unsupported capabilities/ranges, stale projects, outside-root media, nested sequences, proxies, disposal, concurrency and duplicate/uncertain queue prevention. The emitted UXP panel is also exercised through its controls and a local WebSocket fixture. Real artist acceptance of Desktop Validate, OTIO fidelity, and AME output remains required; no native save/export/submission was performed by the assistant.

The older **Inspect in Desktop** button still opens the Shot-based validation-only preview; **Test export** still performs its existing direct video-only test. Use **Rehearse in Desktop** for this new ordered local workflow.
