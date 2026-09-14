# Premiere Open and Save workfiles

Open/Save is the next delivered integration after the Desktop connection. The panel launches BUCK5 Desktop's existing tools; Aquarium browsing, task selection, naming, template formatting, and version scanning stay in Desktop. UXP handles Premiere project operations and reports their results through a dedicated bridge room.

**Shared path mapping (2026-09-14):** Project paths and folder-grant comparisons now use the same `/System/Volumes/Data/buck` → `/buck` mapping as Publisher. Both aliases work against an existing UXP grant for that folder. Other mounts remain distinct. See [PATH_MAPPING.md](PATH_MAPPING.md).

**Planned Edit migration (2026-09-14):** The user confirmed that Premiere workfiles will target the distinct Aquarium Edit type under `Project → Group "Edits" → Edit → Task`. This requires advanced-query Edit browsing in Desktop Open/Save and local Premiere workfile templates; it is not yet implemented. Current Shot-based behavior below remains the delivered implementation. See [Publisher's Edit context contract](PUBLISHER.md#aquarium-edit-context--confirmed-2026-09-14) for the listing query, append creation requirement, and shared context changes.

## Use it

1. Connect the native Premiere panel to signed-in BUCK5 Desktop.
2. Choose the BUCK **Production**. The panel preselects it only when the active project's path contains one unambiguous production name. Aquarium project keys and Premiere project GUIDs are separate identities.
3. Choose **Allow project folder** and grant the production folder containing your workfiles. This grant is saved as a UXP persistent token. Choose it again if the grant expires or the volume changes. A matching Desktop path alone does not grant UXP filesystem access.
4. **Open workfile** opens Desktop's Shot browser. Choose a task and a `.prproj`. The existing save prompt runs before opening. **New file** in that browser launches Save for the selected task.
5. **Save workfile** opens Desktop's naming/version dialog and performs Premiere Save As. With no active Premiere project, it starts the new-file workflow. New files can be blank projects or based on a `.prproj` preset within the authorized folder.

The user-selected initial mapping is `Shot → ae_shot_workfile`; extensions and the default extension are `.prproj`. A read-only call to the running API confirmed that this recipe produces `.prproj` output. It retains the recipe's **`ae/work` directory** for now. Change the mapping in `src/workfiles/driver.ts` once a dedicated Premiere recipe is available. No Asset mapping is supplied; Asset workfiles are not supported in this first integration. Desktop may still expose an Asset context through a generic context picker, but it cannot format that context without a mapping.

Grant a folder that contains the actual template-generated destination, not just the active project's current directory. For example, a conform project in `Post/Conform` can save into the recipe's `Production/shots/.../ae/work` tree only if both are within the chosen production folder. A global preset outside the grant is rejected; blank creation and presets inside the production remain available.

Browser preview displays the controls and can fetch Desktop data, but native file operations and folder grants require Premiere.

## Troubleshooting: window returns but no file appears

On 2026-09-13, a failed New request was traced to a mount mismatch: the user granted `/Volumes/work/current/POST_SANDBOX` (SMB), while Desktop requested `/buck/work/current/POST_SANDBOX/...` (NFS). The panel rejected the path before creating directories. The `.prproj` extension and `ae_shot_workfile` output were valid; no preset was supplied.

In **Allow project folder**, press **Cmd+Shift+G**, enter `/buck/work/current/POST_SANDBOX`, and select that folder. The saved native path may start with `/System/Volumes/Data/buck/`; the panel normalizes this macOS prefix. Selecting the similarly named share in Finder's sidebar can instead grant `/Volumes/work`, which is a different mount. The panel now reports the destination and allowed folder together and logs workfile status to UDT.

The success-toast fix was applied to the sibling BUCK5 repository's `SaveForm.tsx`. It also restores the window on request rejection and resets the busy state after template-format failure. The installed Desktop application requires a rebuild/update to incorporate that source change. No production file was written during this diagnosis; retry New after regranting the matching folder. The actual Desktop `doSave` handler passed eight isolated cases (create/save × success/failure/rejection/format error). Full Desktop package typechecking is blocked by missing workspace module declarations and existing component type errors; no Desktop rebuild was performed.

## Operation contracts

| Request | UXP behavior | Successful response |
| --- | --- | --- |
| `context` | Bound Premiere path, host `premierepro`, selected production name and Aquarium key | HostContext |
| `settings` | Shot mapping, `.prproj` filter/default, no additional open options | Tool settings |
| `is_file_saved` | `false` when a project exists; `true` with no project | `{value: boolean}` |
| Open's `save_file` | Save the bound active project in place | `{value: true}` |
| `open_file` | Validate existing authorized `.prproj`, then `Project.open` | `{value: true}` |
| Save's `save_file` | Validate destination, create missing directories, reject collision unless explicitly allowed, then `Project.saveAs` | `{status: 'success'}` |
| `create_file` | Create a blank project or open a Premiere preset and Save As | `{status: 'success'}` |
| `launch_app` | Accept only Open's New → Save request and preserve task/startup flags in a new room | `{value: true}` |

The launcher sends `launch_tool` to `_tools_host` with a unique `app_id`; the driver joins that same room before startup completes. Handlers are installed before connection. Each room captures the active Premiere GUID/path. Project changes, disposed rooms, invalid paths, wrong extensions, and inaccessible folders stop the operation. Mutations are serialized across rooms owned by the Workfiles component. Closing the panel or losing Desktop closes its rooms; commands are never replayed on reconnect. An operation already executing in Premiere cannot be cancelled by closing a socket.

Save As updates the active project and its native Project object; the driver updates its binding after success. It verifies a nonempty destination before reporting success. If a native save completes but subsequent verification fails, the panel reports failure; inspect the destination before retrying. File existence checks prevent ordinary collisions but are not an atomic cross-machine version reservation.

Premiere's documented UXP Project API provides no dirty-state query, so Open conservatively shows Desktop's save question even for an already-saved project. A failed/cancelled in-place save closes the Open room without a success response, preventing Desktop from proceeding to open a different file.

## Verified in Premiere 26.5 on macOS

The native diagnostics ran through the actual Desktop bridge, with writes confined to newly created UXP temporary folders:

- Real OpenDialog and SaveDialog windows launched and requested both `context` and `settings`.
- Blank project creation, Save As into newly created nested directories, reopening, ordinary Save, and creation from a `.prproj` preset succeeded.
- An existing destination with `overwrite: false` returned `failed`.
- All three resulting project files were nonempty.
- Temporary projects were closed and the original artist project remained active, with the same GUID/path. It was never saved or closed by the diagnostic.

`bun run check` passes 25 tests / 849 assertions, including emitted UXP bundle tests, project switching and disposal, concurrent requests, cancelled saves, invalid requests, folder scope, missing volumes, collisions, and client/bridge regressions. Browser production build also passes.

These checks establish real Desktop startup and real Premiere file operations over the bridge. They do not claim a click-through validation of production task picking, naming, save-prompt buttons, large projects, network-volume performance, or the native folder picker. Those remain artist acceptance checks. No production workfile was created by testing.

## Known Desktop behavior to fix upstream

The following Open issues remain in Desktop. The Save feedback issue was fixed in source on 2026-09-13; an installed Desktop build must include that change:

- `buck5-tools-opendialog/src/components/OpenDialogBrowser.tsx`: `save_file`, `open_file`, and `launch_app` use the bridge's default five-second timeout. Large project saves/opens or slow window startup may outlive it. Open also hides its window before opening, so an error may leave it hidden. Use non-expiring requests for host operations, validate success, and restore the window on failure; verify this with long operations. The panel reports native completion/error and does not replay timed-out work.
- The same file calls the open callback for any resolved `save_file` response. The UXP driver closes the room on failed save to prevent that path; upstream should explicitly check `payload.value`.
- Fixed in source: `buck5-tools-savedialog/src/components/SaveForm.tsx` now shows success only in confirmed-success branches. Previously its unconditional success toast overwrote failure feedback. The panel's status reports the actual native result.

## Reproduce native checks

After a normal build, run `bun run build:workfile-diagnostics` and reload the plugin in UDT. In its debugger:

```js
const check = require('./workfile-check.js');
const endpoints = { apiUrl: 'http://localhost:API_PORT', bridgeUrl: 'ws://localhost:BRIDGE_PORT' };
const production = { id: 'ACTUAL_AQUARIUM_KEY', name: 'ACTUAL_PRODUCTION_NAME' };
// Keep a global reference: UXP's debugger can collect an otherwise unreferenced promise.
globalThis.checkPromise = check.verifyDialogHandshake(endpoints, production)
  .then(dialogs => check.verifyTemporaryProjects(endpoints, production)
    .then(native => globalThis.checkResult = { dialogs, native }))
  .catch(error => globalThis.checkResult = { error: String(error) });
// Inspect checkResult after the promise settles.
```

The first check briefly opens/closes real Desktop windows. The second creates and closes only its temporary projects; avoid interacting with Premiere while it runs. Rebuild normally afterward so diagnostics are excluded from the shipped CCX. The permission grant used by the panel is not changed by these diagnostics.

References: [Premiere Project API](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/project/), [OpenProjectOptions](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/openprojectoptions/), [CloseProjectOptions](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/closeprojectoptions/).
