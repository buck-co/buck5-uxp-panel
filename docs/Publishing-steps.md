# Desktop Publisher steps

## Server export beta

The [macOS beta](BETA.txt) exports to the server with no Aquarium writes. Media Encoder queue start defaults to on. In Desktop Publisher, **Check dependencies** and **Export MP4** are checked by default for every sequence. Clear individual checkboxes to skip a media and proxy scan or a review.

| Step | Phase | Behavior |
| --- | --- | --- |
| Check dependencies | Validating | Optionally scan media and proxy paths. Project, sequence, preset and destination checks still run at export. |
| Export OTIO | Publishing | Write and verify the full timeline for each selected sequence. |
| Export MOV | Publishing | Once all timelines are verified, queue the batch once, then wait for each master. |
| Export MP4 | Publishing | When selected, check the review tools and source dimensions, encode locally, verify and copy to the server. |
| Report result | Finalizing | Verify the required files and any requested MP4. A failed review blocks success. |

For multiple sequences, **Batch timelines** puts all OTIO rows first. When automatic start is on, the panel requests an AME launch, submits the batch and waits briefly for queue events before requesting a start. Premiere 26.3 or newer is required for automatic start. This affects all waiting jobs. If the start is unconfirmed, start AME's queue manually and retry in the same session to reuse the existing submissions.

For a selected MP4, ffprobe reads video and audio metadata together from the MOV in one invocation. It checks ProRes profile, requested alpha, frame size and count, and stereo audio before encoding. The elapsed time includes starting the shared executable and accessing the server file. Each probe has a 90-second timeout. The panel logs the sampled master check time in milliseconds.

Desktop omits unchecked rows from execution. The panel checks FFmpeg and ffprobe only at the MP4 step. Use Advanced / Diagnostics to check tool availability before saving. A failed MP4 can be retried without saving a new version or resubmitting a completed MOV.

The Premiere panel shows live encoded frame counts, elapsed time, verification and copy status. Existing Desktop builds show a spinner. The [optional Desktop patch](patches/publisher-progress.patch) targets the buck5 repository and needs a separate Desktop build. It advertises `context.acceptsPublishProgress` on MP4 requests. The panel then sends `publish_progress` events with the active item ID, message and optional percentage. Final results still travel through the normal publish response.

## Earlier pilot modes

Desktop runs each phase across the selected sequences. Every row identifies the sequence and its position in the batch. Validation alone leaves the project unchanged. When the artist confirms a production publish, Premiere uses **Save As** once for the batch before validation and export. The new workfile includes pending edits and remains active. Rehearsal saves in place and uses the current workfile number when available.

## Shared production version

By default, the panel previews the next number above the highest version in the open workfile series, the selected render folders and the selected Aquarium Tasks. If the project is at v003, one render is at v007 and another Task is at v012, the project and all selected sequences publish as v013. Only a trailing `_v<digits>` identifies a workfile version. A project without that suffix starts a new series at v001 unless a higher number is needed. Timeline names stay unchanged.

In **Publish to Aquarium** mode, check **Override version** in Edit mappings or the Publish tab. Enter `20` or `v020` to use v020 for the entire batch. The value must be a positive whole number at least as high as Auto. The output previews update together. Uncheck the option to return to Auto. Cancel restores the previous settings. Refreshing the selection or switching to Rehearsal clears the override. **Save mappings** still saves pending changes in place. Desktop performs Save As when the artist confirms the production publish.

The panel rechecks destinations before Save As. The workfile, render folders, MOV, MP4, OTIO, PublishFiles and Aquarium Task Versions use the shared number. If a version is taken before saving, refresh and review the new paths. A later failure leaves the saved project in place. Retry in the same Publisher session reuses it. An unconfirmed save blocks export until the artist inspects the project and reopens Publisher.

| Step | Rehearsal | Production |
| --- | --- | --- |
| **Check dependencies** | Check the project, timeline, timing, dimensions, export range, OTIO support, Media Encoder availability, media and proxy paths, MOV preset and MOV and OTIO destinations. | Also check for MP4 collisions and the even dimensions required by H.264. |
| **Export Medias** | Export and verify full OTIO, submit the selected range to Media Encoder and verify MOV completion. | Also verify ProRes and stereo audio, encode an MP4 locally and verify its server copy. |
| **Publish to Aquarium** | Omitted | Register three PublishFiles and create one Task Version per sequence. Attach the MP4 and OTIO to that Version. The MOV stays on disk. |
| **Report result** | Confirm MOV and OTIO. | Confirm delivery of all three files and both attachments. |

## Batch execution

Desktop waits for each row to finish. The first **Export Medias** row queues the entire validated batch before waiting for a render. For each sequence the panel rechecks dependencies and reads back a nonempty OTIO Timeline with tracks before submitting the MOV. The OTIO always covers the full timeline, including when the MOV uses In/Out. A submission failure identifies the affected sequence, even if it occurs while the first row is active.

If automatic queue start is off, start the queue manually in Media Encoder during **Export Medias**. Each row waits for a nonempty MOV and either an encoder completion event or stable file size. Rehearsal ends its media checks there. In production the panel verifies each review before Desktop starts the Aquarium phase.

A retry in the same session reuses confirmed submissions and checks verified output sizes. Uncertain exports or queue submissions require inspection. A partial Aquarium retry skips acknowledged registrations, Versions and attachments. See the [pilot guide](PUBLISH_PILOT.md) for recovery details.

Each attached Media uses the full render basename, including `.mp4` or `.otio`. The OTIO remains a JSON timeline on disk. The panel sends its original bytes as a binary attachment and checks the name, original filename and extension on the uploaded Media. If the name check fails, Retry uses the saved Media key to finish naming without uploading another copy.

Shot Tracker creates a named Media child before its direct Aquarium upload for Edits. BUCK5 Desktop exposes a combined Version upload that creates an empty Media child. The panel saves its key, reads the Media and sends only mismatched fields directly in the body of `PATCH /advanced/items/{key}`. The daemon passes that body to `update_data()`. The panel reads the Media again to verify any correction before reporting success. Aquarium’s internal storage filename stays unchanged.

The media scan includes referenced audio, video, proxies and nested sequences. It excludes unused project-bin items. Effects, LUTs, fonts, MOGRT internals, individual image-sequence members and filesystem symlinks have limited coverage.
