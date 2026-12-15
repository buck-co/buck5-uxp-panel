# Premiere → Aquarium publish flow

## Latest change: independent timeline preview

MOV and MP4 now use independent timeline exports with the same captured project, sequence, Full sequence range, Edit/Task context, output version and basename. The preview uses `BUCK_H264_10Mbps.epr` from the shared preset folder, while the MOV uses the separately selected master preset. MP4 submission does not wait for MOV completion and does not read the MOV. This supersedes the MOV-to-MP4 transcode requirements below.

The Make preview MP4 step now queues a real AME job. MOV and MP4 have separate attempted/accepted state and retry protection. Validation checks both preset extensions and all three output collisions (MOV, OTIO, MP4). Disabling the Make preview MP4 step skips the preview job; since 2026-11-12 it is a top-level step and no longer follows the Aquarium group. Actual Aquarium actions still return skipped because the deployed API contract is unresolved. Neither queue acceptance is treated as render completion; preview upload must eventually await its own correlated MP4 completion event. Native completion tracking remains pending.

## Requested workflow

This supersedes the earlier proposal to register/upload before Media Encoder submission.

1. Validate the timeline, dependencies, preset and destinations; save the source project.
2. Export and verify the local OTIO.
3. Export the MOV through Media Encoder, waiting for confirmed completion of this specific job and verifying its output.
4. Publish to Aquarium:
   - Create Aquarium Version under the selected Edit Task.
   - Upload OTIO to Aquarium as a Media child of that Version.
   - Make preview MP4 by transcoding the completed MOV; wait for MP4 completion and verify output.
   - Upload preview file to Aquarium as another Media child of the same Version.
5. Report the actual created Version and media records.

The MOV must be rendered before the Aquarium group executes. An accepted AME submission is not completion. The MP4 source must be the completed MOV, not a second timeline export.

## Implemented now

The Publisher overview shows `Make preview MP4` as its own step after Media Encoder submission, then one selectable `Publish to Aquarium` row. That row's three children (Create Aquarium Version, Upload OTIO, Upload preview file) are sent with `hidden: true`: Desktop's overview skips hidden items, but its executor still flattens and runs them in order, and disabling the parent excludes all of them. Desktop's "show hidden items" setting reveals them. The parent has no execution phase; its children own their work.

Current rehearsal continues to submit a MOV and export local OTIO. The three Aquarium children are explicitly labelled pending and return skipped. No render completion, MP4 generation, Version creation or media upload is claimed. The final rehearsal message still reports queue submission only.

## Integration requirements

### Corrected transport contract and current blocker

The Shot Tracker's `createVersionOnTask` uses **Aquarium's direct authenticated API**, not the BUCK5 client. Its `/items/{task_key}/append` route must not be sent to the BUCK5 proxy. Likewise the multipart fallback and `/items/{key}/trash` belong to Aquarium's direct API.

The local BUCK Daemon REST API request collection instead documents `POST /tasks/{task_id}/versions` with `versionName` and `description` (also showing template/filepath options). The new `src/publisher/aquarium.ts` adapter uses this daemon route after validating the selected Edit/Task ancestry, and uses the tracker-confirmed daemon route `POST /versions/{version_id}/upload` for both files. This adapter is tested with mocked responses and is not yet wired to execute the pending Publisher steps.

Read-only inspection on 2026-09-15: the current daemon at localhost:49356 omits both routes from `/openapi.json`; OPTIONS requests to both returned 404. A compatible daemon or a confirmed alternative BUCK5 endpoint is needed before live publishing can be enabled. No live Version or Media was created. The selected Task context now reaches the rehearsal driver, although rehearsal remains local-only.

The preview preset is confirmed as `BUCK_H264_10Mbps.epr`. MOV completion correlation and the native preview conversion remain to be connected and verified.

- Adobe documents `EncoderManager.EVENT_RENDER_COMPLETE`, `EVENT_RENDER_ERROR`, and `EVENT_RENDER_CANCEL`, and `EventManager.addEventListener`/`removeEventListener`. Confirm the native event payload's job/output identifiers so unrelated queue jobs cannot advance this publish. Subscribe before submission, retain correlation per sequence, and clean up listeners on closure, failure and completion. Closing the panel must not be represented as cancelling a running AME job.
- Keep the MOV export step pending until its matching completion event and nonempty expected file are verified. Handle cancellation/error explicitly. Desktop's current publish request uses no timeout; define any application timeout and recovery policy deliberately.
- Select an approved MP4 `.epr` preset and confirm its output settings. Adobe's `EncoderManager.encodeFile` supports transcoding the MOV; confirm its TickTime/work-area arguments and start-queue behavior for the installed host. Track MP4 completion separately.
- The `buck-shot-tracker` sources demonstrate the following Aquarium direct API and daemon contracts (see the transport correction above):
  - Create the Version with `POST /items/{task_key}/append`, body `{ "item": { "type": "Version", "data": { "name": "v003", "description": "..." } }, "edge": { "type": "Child", "data": {} } }`. The response is either the Version item or `{ "item": Version }`; retain its `_key`.
  - Upload each completed file by path through the BUCK5 daemon with `POST /versions/{version_key}/upload`, body `{ "filepath": "/absolute/path/file.ext", "name": "file.ext" }`. The daemon reads the file from disk and creates the Media child under that Version. The response is either the Media item or `{ "item": Media }`; retain its `_key` and `data`.
  - This path upload is the preferred Premiere/Desktop route for large files. The tracker uses a ten-minute request timeout because the daemon may transcode before returning. It only falls back to `POST /items/{media_key}/upload` multipart when the daemon path route fails and the host bridge can read the file.
  - Both OTIO and MP4 must call the upload route with the same Version key. Do not use the generic publish-file endpoint or create an edge separately; the Version upload route creates the required direct `Version → Media` child.
  - On a failure after Version creation, the tracker soft-deletes the new Version with `DELETE /items/{version_key}/trash` as best-effort rollback. Retry/idempotency should preserve the Version key and avoid creating a duplicate Version after an uncertain response.
- Preserve Version and Media IDs across retries. Never create another Version or enqueue another encode merely because a response was lost. Disabled prerequisites must block dependent actions, not fabricate successful state.
- Real Edit/Task context must be carried into this workflow. The current local rehearsal deliberately has an empty workfileContext; it is not sufficient for Aquarium writes.

## References

- [Adobe EncoderManager](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/encodermanager)
- [Adobe EventManager](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/eventmanager)
