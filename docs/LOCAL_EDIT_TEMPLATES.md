# Edit / Premiere templates — development fixture and Desktop handoff

Status: proposed server definitions, tested locally in the UXP panel. No server templates have been changed. The downloaded Aquarium CSV is a snapshot of the server registry, not an application input.

## Canonical hierarchy

`Production/edits/{edit}/{task}/ppro/...`

The static `edits` is plural and lowercase; the task directory appears once. An Aquarium Edit is distinct from a Shot and from a Premiere timeline. Context is Project → Edits Group → Edit → Task. The Group is represented by the static `edits` directory, with no Sequence token.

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
  "ppro_edit_render": "{@ppro_edit_root}/render/{@ppro_edit_output_name}/{@ppro_edit_filename}",
  "ppro_edit_publish": "{@ppro_edit_root}/publish/{@ppro_edit_output_name}/{@ppro_edit_filename}"
}
```

## Run the local environment

From the panel repository:

```sh
BUCK5_TEMPLATE_PROVIDER=local bun run dev
```

Load `dist-local/manifest.json` in UXP Developer Tools. For the native environment addon, run `BUCK5_TEMPLATE_PROVIDER=local bun run dev:hybrid` and load `dist-hybrid-local/manifest.json` (requires built native addon binaries). These have the same plugin ID as the regular build: load only one at a time.

Browser inspection: `BUCK5_TEMPLATE_PROVIDER=local bun run dev:browser`. Native file access/export still requires Premiere. Restart the build process when changing the environment flag; reload the UXP plugin after rebuilding. Regular builds without the flag use the server. Production mode rejects the local flag; local outputs are isolated from normal package directories.

Connect to Desktop normally, select the production's Edit and Task, and use **Resolve output path**. The panel sends `ppro_edit_render` to its configured API client. A fetch interceptor answers only proposed Edit template formatting requests locally. Authentication, graph traversal, and unrelated template requests continue to Desktop. Unknown proposed template names or missing tokens fail locally.

This simulates formatting only. Resolve output path still uses real UXP folder access and may create destination folders through the existing file adapter. Export and publish controls retain their normal behavior. The simulation does not provide a separate filesystem sandbox.

## API contract and example

Use the existing `POST /templates/format` request shape with `templateName: "ppro_edit_render"` and string data values:

| Token | Example | Meaning |
| --- | --- | --- |
| network_share | buck | Platform root input |
| project | POST_SANDBOX | Project folder name |
| edit | Launch | Aquarium Edit name |
| task | Online | Task name |
| version | 2 | Numeric version, without `v`; `*` for discovery |
| extension | mov | No leading dot; use prproj for workfiles or otio for sidecars |

Return `{ "templateName": "ppro_edit_render", "output": "<expanded path>" }`.

Expected macOS paths:

```text
/buck/work/current/POST_SANDBOX/Production/edits/Launch/Online/ppro/work/Launch_Online_v002.prproj
/buck/work/current/POST_SANDBOX/Production/edits/Launch/Online/ppro/render/Launch_Online_v002/Launch_Online_v002.mov
/buck/work/current/POST_SANDBOX/Production/edits/Launch/Online/ppro/render/Launch_Online_v002/Launch_Online_v002.otio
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
5. Confirm padding, name/folder-name selection, sanitization and platform behavior against these examples. Then switch panel rendering to the server's new template and remove its legacy Shot adaptation.

The local interceptor applies only to requests originating in this panel. Desktop Open/Save dialogs perform their own API requests and are not intercepted. Their existing Shot mapping is unchanged. `/templates/parse` and `/templates/resolve` remain server calls; local support for those operations is not claimed.

## Verification

`bun test tests/templates.test.ts` checks generated-client interception and forwarding, exact output paths, wildcard versions, MOV/OTIO naming, failure cases, and agreement between this fixture and the executable JSON. Native Premiere acceptance is a separate manual check.
