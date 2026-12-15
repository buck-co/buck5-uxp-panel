# Edit / Premiere templates — development fixture and Desktop handoff

Status: proposed server definitions, tested locally in the UXP panel. No server templates have been changed. The downloaded Aquarium CSV is a snapshot of the server registry, not an application input.

## Creative render layout — 2026-11-12

Publisher renders use `Production/edits/render/{creative}/{edit}/{task}/{app}/{creative}_{edit}_{task}_v{version}/` with the MOV master, MP4 review and OTIO side by side under that name. `{creative}` is the Aquarium Group under Edits (the `editGroup` token); `{app}` is the software shortname (`ppro`). Each sequence stores its Creative in project metadata as `Buck5CreativeKey`, next to `Buck5EditKey` and `Buck5TaskKey`. Workfiles stay one per project and task under `Production/edits/work/{app}/{task}/{project}_{task}_v{version}.{ext}`, which Desktop builds with the server's `edits_work_task` template. This supersedes the grouped layout below.

## Grouped Publisher render update — 2026-10-03

Publisher renders now require `editGroup` and use `Production/edits/{editGroup}/{edit}/{task}/ppro/render`. Workfile and publish templates below retain their existing ungrouped layout. Publisher currently builds this destination locally from the mounted project root, without calling `/templates/format`. The fixture documents the future server contract; missing Edit templates do not block Publisher.

## Existing workfile/publish hierarchy

`Production/edits/{edit}/{task}/ppro/...`

The static `edits` is plural and lowercase; the task directory appears once. An Aquarium Edit is distinct from a Shot and from a Premiere timeline. Context is Project → Edits Group → Edit → Task. Workfile/publish paths retain the static `edits` directory. Render paths additionally include the actual Edit Group name; no path uses a Sequence token.

## Exact local fixture

The executable copy is `src/templates/fixture.json`. The first three rows reproduce existing base definitions for offline expansion; retain the server's existing versions when adding the remaining rows. Suggested tags: `base` for Edit roots and `premiere pro` for `ppro_edit_*`.

```json
{
  "projects_root": "{network_share}/work/current",
  "project_root": "{@projects_root}/{project}",
  "production_root": "{@project_root}/Production",
  "edits_root": "{@production_root}/edits",
  "edit_root": "{@edits_root}/{edit}",
  "edit_task_root": "{@edit_root}/{task}",
  "ppro_edit_root": "{@edit_task_root}/ppro",
  "ppro_edit_output_name": "{edit}_{task}_v{version}",
  "ppro_edit_filename": "{@ppro_edit_output_name}.{extension}",
  "ppro_edit_workfile": "{@ppro_edit_root}/work/{@ppro_edit_filename}",
  "ppro_edit_render_name": "{editGroup}_{edit}_{task}_v{version}",
  "ppro_edit_render": "{@ppro_edit_render_root}/{@ppro_edit_render_name}/{@ppro_edit_render_name}.{extension}",
  "ppro_edit_publish": "{@ppro_edit_root}/publish/{@ppro_edit_output_name}/{@ppro_edit_filename}",
  "ppro_edit_render_root": "{@edits_root}/render/{editGroup}/{edit}/{task}/ppro"
}
```

## Run the local environment

From the panel repository:

```sh
BUCK5_TEMPLATE_PROVIDER=local bun run dev
```

This writes the same `dist/plugin/` as a regular build and reloads it in Premiere; the connection message says “Local Edit templates enabled” so you can tell which variant is loaded. Run `bun run dev` without the flag to switch back.

Browser inspection: `BUCK5_TEMPLATE_PROVIDER=local bun run dev:browser`. Native file access/export still requires Premiere. Restart the build process when changing the environment flag; reload the UXP plugin after rebuilding. Regular builds without the flag use the server for other template operations; Publisher render destinations are local in every build. `bun run package` refuses to run with the local flag set.

Connect to Desktop normally, select the Edit and Task for each sequence, and use **Rehearse in Desktop**. Rehearsal preparation resolves each destination: the panel sends `ppro_edit_render` to its configured API client. A fetch interceptor answers only proposed Edit template formatting requests locally. Authentication, graph traversal, and unrelated template requests continue to Desktop. Unknown proposed template names or missing tokens fail locally.

This simulates formatting only. Rehearsal preparation uses real UXP folder access and creates the validated destinations. Export and publish controls retain their normal behavior. The simulation does not provide a separate filesystem sandbox.

## API contract and example

For future server integration, use the existing `POST /templates/format` request shape with `templateName: "ppro_edit_render"` and string data values:

| Token | Example | Meaning |
| --- | --- | --- |
| network_share | buck | Platform root input |
| project | POST_SANDBOX | Project folder name |
| editGroup | Campaign | Aquarium Group name, required for render formatting |
| edit | Launch | Aquarium Edit name |
| task | Online | Task name |
| version | 2 | Numeric version, without `v`; `*` for discovery |
| extension | mov | No leading dot; use prproj for workfiles or otio for sidecars |

Return `{ "templateName": "ppro_edit_render", "output": "<expanded path>" }`.

Expected macOS paths:

```text
/buck/work/current/POST_SANDBOX/Production/edits/Launch/Online/ppro/work/Launch_Online_v002.prproj
/buck/work/current/POST_SANDBOX/Production/edits/Campaign/Launch/Online/ppro/render/Launch_Online_v002/Launch_Online_v002.mov
/buck/work/current/POST_SANDBOX/Production/edits/Campaign/Launch/Online/ppro/render/Launch_Online_v002/Launch_Online_v002.otio
/buck/work/current/POST_SANDBOX/Production/edits/Launch/Online/ppro/publish/Launch_Online_v002/Launch_Online_v002.mov
```

MOV and OTIO use the same version and basename. The fixture defines both render and publish destinations; it does not specify promotion/copying between them. The panel currently exercises render formatting. Each Edit/Task pair has one filename stem; multiple timelines targeting that same pair require deliberate version allocation.

## Local processor assumptions to confirm against the server

- Recursive `{@name}` expansion; missing tokens, unknown references and cycles are errors.
- Positive integer versions are padded to at least three digits. `*` is retained for discovery; never use wildcard results as write destinations. Padding is processor policy, not encoded in `{version}`.
- Names are trimmed, cross-platform invalid filename characters and control characters become underscores, and trailing dots/spaces are removed. Empty results fail. Sanitization can create name collisions; this is not entity identity validation.
- `network_share=buck` maps to `/buck` by default; explicit `X-BUCK-OS: win32` maps to `//buck`. The current panel dev flow defaults to macOS. Native Windows integration must supply that header and confirm server OS conventions.
- Extensions contain only letters/digits and are lowercased.
- The panel discovers the next render version as the highest matching version plus one. Formatting does not reserve a version or prevent concurrent users selecting the same version.

This is a proposed subset of processor behavior, not a verified reproduction of server sanitization. Compare concrete and wildcard results with the real API before rollout.

## Desktop/API integration requested

1. Add the Edit and Premiere definitions to the server registry using the existing base roots.
2. Support `edit` context in format, parse and resolve. Resolve should return actual Project / Edits Group / Edit / Task entities with verified relationships; parsing strings alone does not do this.
3. Update Desktop Open/New/Save As browsing for Edit and map `Edit` to `ppro_edit_workfile`. Workfile extension is `prproj`.
4. Use `ppro_edit_render` for video and adjacent OTIO, and agree on how `ppro_edit_publish` is used.
5. Confirm padding, name/folder-name selection, sanitization and platform behavior against these examples. Publisher currently formats render destinations locally; its legacy Shot adaptation has been removed. Deploy and verify this grouped server contract before switching Publisher back to API formatting.

The local interceptor applies only to requests originating in this panel. Desktop Open/Save dialogs perform their own API requests and are not intercepted. Their existing Shot mapping is unchanged. `/templates/parse` and `/templates/resolve` remain server calls; local support for those operations is not claimed.

## Verification

`bun test tests/templates.test.ts` checks generated-client interception and forwarding, exact output paths, wildcard versions, MOV/OTIO naming, failure cases, and agreement between this fixture and the executable JSON. Native Premiere acceptance is a separate manual check.
