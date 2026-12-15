# Premiere Publish pilot

> This guide describes the earlier pilot. For the current [macOS server export beta](BETA.txt), Rehearsal and Aquarium delivery are disabled and automatic queue start defaults to on.

The approved [336 px dock](https://www.figma.com/design/jE4OyinVePbxuMMmpCmz7u/BUCK5_UXP_PANEL?node-id=38-251) uses the Premiere Project panel selection. The [interactive study](design/index.html) runs on fixture data. The UXP build requires Premiere, a BUCK5 launch context and mounted storage. Use a sandbox project for host qualification.

## Artist workflow

1. Launch Premiere from BUCK5. Open a saved project. Select sequences in the Project panel and refresh. Each row shows the Premiere **Sequence** name beside its ProRes setting. **Output** shows the proposed MOV filename from the mapped Creative, Edit, Task and shared batch version. Check the pairing for each row before publishing.
2. Choose **Set up sequences** or click a row. Assign Creative → Edit → Task. Confirm the full server destination. Set a batch master and optional overrides. **Use batch** clears an override. The alpha switch requires 4444. Encoding choices belong to this panel session.
3. **Save mappings** writes changed Creative, Edit and Task IDs into Premiere metadata, saves the project including any pending edits, then checks the stored IDs. Cancel or Escape discards a draft. If Premiere reports a failure after metadata was written, inspect the active project before retrying. Cancel cannot undo a completed host transaction. The plugin includes the three ProRes presets. If a preset is unavailable, close the mapping window and use **Locate preset** in the dock to select the requested `.epr` file.
4. For **Publish to Aquarium**, check **Override version** in Edit mappings or the Publish tab to choose a batch number. Enter a number such as `20` or `v020`. Check each output preview. To return to the suggested version, uncheck the option.
5. **Publish** opens Desktop Publisher for review, comments, validation and execution. Rehearsal is the default. Choose a separate output folder for rehearsal. The panel creates a unique rehearsal subfolder when Desktop begins exporting. Rehearsal currently produces only MOV and OTIO and writes no Aquarium records. Each sequence has one **Check dependencies** row covering the timeline, export capabilities, media, proxies, preset and destinations. See [Desktop Publisher steps](Publishing-steps.md). Production requires a saved project inside the launch production under `Production/edits/work/<task>/ppro/`.
6. Leave automatic queue start off unless all waiting AME jobs may run. Otherwise start the queue manually in AME. Desktop waits during **Export Medias**. **Publish to Aquarium** runs in finalization after the batch exports succeed. A successful production run has three PublishFiles and one Task Version per sequence. Both MP4 and OTIO attach to that Version. The MOV stays on disk. Production uses Save As once at the start of the batch. The Premiere workfile and every selected render use the reviewed batch version. Retry reuses the saved workfile within the same session.

Open, Save and Load launch the Desktop tools. Open and Save retain the existing workfile driver and its [Shot limitations](WORKFILES.md). Loader exposes no Premiere import actions in this pilot.

## Media and recovery

AME queues one ProRes master per selected sequence. Native OTIO always describes the full timeline. In production, the FFmpeg job reads the MOV, including its audio, so In/Out is applied only once. The native helper checks the master profile, frame count, dimensions and stereo audio. It uses Shot Tracker’s libx264 High, yuv420p, 8 Mbps, 10-frame GOP, faststart and AAC 128 kbps settings without scaling. Odd source dimensions block this recipe. Review output is opaque. Qualify alpha interpretation and review background in AME before release.

FFmpeg encodes the MP4 in the workstation’s temporary folder. Allow space for one review at a time. After probing the review, the helper copies it into a hidden staging directory beside the server master, compares the local and server bytes and rechecks the master’s size and modification time. On macOS it creates the final name with a hard link on the share, with exclusive rename as a fallback. Windows uses a move without replacement. The helper removes its temporary files after success or failure. An interrupted process may leave temporary files behind.

The panel refuses existing versions and blocks delivery on missing files, failed registration or either missing attachment. Desktop Retry in the same session reuses successful steps. After a lost response, restart or ambiguous write, inspect Aquarium and the output directory before retrying. The local journal records acknowledged IDs only. Do not assume that a timed-out server request made no changes.

## Build and verify

The current macOS beta uses the shared FFmpeg 8.1.2 and ffprobe executables described in [the tester guide](BETA.txt). The Windows candidate expects `C:\Program Files\FFmpeg\bin`. Binaries are external dependencies. The plugin bundles both supplied RGB presets and the audio-enabled 4444 alpha candidate.

```sh
bun run build:native --sdk /path/to/uxp-hybrid-plugin-sdk
bun run build
bun test
bun run lint
bun run build:browser
bun scripts/package.ts --pilot
```

For macOS, run the following synthetic media and compiled add-on checks. The temporary directory contains three synthetic clips with stereo tracks and their reviews.

```sh
bun run test:native --sdk /path/to/uxp-hybrid-plugin-sdk
c++ -std=c++17 -Wall -Wextra -Werror -I native/src native/tests/review.cpp -o native/build/tests/review
native/build/tests/review "$(mktemp -d /private/tmp/buck-review.XXXXXX)"
```

For Windows, build from the x64 Visual Studio Developer Command Prompt with the Adobe SDK. Windows compilation, installation and network paths still require verification on Windows. Use the [production plan](ADOBE_DCC_PLAN.md) for release gates. The macOS pilot uses development signatures and the existing example plugin ID. It is unsuitable for studio distribution.

## Acceptance still required

- Run the dock and modal in Premiere and verify save, reopen, dropped selections, rendering and retry. Check actual audio, alpha, timebase and frame boundaries for each preset.
- Confirm the target daemon schema, PublishFile labels, software ID field, multipart handling and UXP memory use on real large MP4s. Read back both attachments and confirm playback. No live registration was exercised during local tests.
- Verify version folder reservation and MP4 placement on both platforms, including concurrent artists and interrupted writes. Confirm Desktop waits through long exports and uploads.
- Validate the signed package, permanent ID, deployment of FFmpeg and rollback. After Effects remains a separate pilot.
