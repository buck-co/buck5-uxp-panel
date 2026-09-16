1. Check timeline and export capabilities
Confirms the captured export setup is still valid:
- The same Premiere project is active.
- The selected timeline still exists.
- Its dimensions, timing, and In/Out points haven’t changed.
- The project has a saved path, and a preset and output folder are selected.
- The timeline is nonempty and uses Full sequence.
- Native OTIO export is available, and Media Encoder is installed.
This step only checks the setup.
2. Check media and proxy paths
Checks the dependencies used by the selected timeline:
- Scans audio and video clips, including nested timelines and attached proxies.
- Checks Premiere’s reported offline status.
- Verifies that media paths are inside the selected project folder.
- Reports missing or uninspectable references, including where they occur in the timeline.
- Recognizes the confirmed /System/Volumes/Data/buck → /buck path alias.
It does not copy or relink media. It also doesn’t inspect unused project-bin media or independently verify every physical file on disk.
3. Check preset and paired destinations
Checks that the export settings and filenames are usable:
- Confirms the selected preset and output folder haven’t changed.
- Checks that the preset file is nonempty.
- Asks Premiere whether the preset produces a MOV.
- Determines the video filename and matching OTIO filename.
- Lists the output folder and checks for existing files that would collide.
For example:
CraterLake_edit_v003.mov
CraterLake_edit_v003.otio
It prepares and checks the destinations; it does not export anything or reserve those filenames.
4. Create Aquarium Version — skipped in rehearsal
This is currently a placeholder.
- Returns skipped.
- Creates no Aquarium Version or other record.
Its intended future role is to register the publish before the export is submitted, once the Desktop/API contract is implemented.
5. Export and verify local OTIO
This is the first listed step that writes an output file:
- Requires the source project to have been saved through Publisher.
- Requires successful media and destination checks.
- Rechecks dependencies and destinations.
- Exports the selected full timeline as an OTIO beside the planned MOV.
- Reads the result and verifies that it is nonempty, valid JSON, and identifies itself as an OTIO Timeline with tracks.
That verification is a basic structural check; it doesn’t prove that every edit or effect translated correctly.
If an export was already attempted unsuccessfully, it blocks an automatic overwrite. A previously verified OTIO in the same session is checked again instead of re-exported.
6. Upload OTIO to Aquarium — skipped in rehearsal
Another placeholder:
- Returns skipped.
- Uploads nothing.
- Leaves the OTIO in the local output folder.
Its intended future role is to attach the OTIO to the Aquarium publish.
7. Submit matching MOV to Media Encoder
Queues the actual video export:
- Requires a verified OTIO from this session.
- Rechecks media dependencies, the OTIO, and destinations.
- Submits the selected full timeline using the chosen preset and planned MOV path.
- Records whether Premiere confirmed submission.
- Prevents duplicate submissions on retry.
Success means the job was accepted for queuing. It does not mean the MOV has finished rendering or passed quality checks.
If submission returns an uncertain outcome, automatic resubmission is blocked so you can inspect Media Encoder first.
8. Report local rehearsal result
Summarizes the submission:
- Reports the MOV and OTIO paths.
- Reminds you to check Media Encoder for completion.
- States that Aquarium registration and upload were skipped.
If no queue submission was confirmed—for example, in an OTIO-only run—this step returns skipped. It does not inspect the final rendered video.
Before these steps: save the project
When Desktop requests the save during Publish, the panel saves the current Premiere project. For a batch, it saves once for all selected timelines. Running checks alone doesn’t perform that save.
The first three checks remain locked. Later steps are selectable, but their prerequisites still apply—for example, Media Encoder submission requires a verified OTIO.