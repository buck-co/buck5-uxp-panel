# BUCK5 launch environment: Hybrid add-on

The Hybrid build adds `buck5-environment-v5.uxpaddon`, a C++ library exposing `readLaunchEnvironment()`. It reads the environment inherited by Premiere. It does not spawn a shell or inspect the environment of Desktop, Terminal, or the browser preview.

The same library exports `reviewJob()` and a `reviewProtocol` marker. The panel checks for `buck-ffmpeg-8.1.2-v5` and the FFmpeg tools when starting an enabled MP4 step. Skipping MP4 requires neither tool. On macOS both ffmpeg and ffprobe must be executable under `/System/Volumes/Data/buck/globalprefs/PIPELINE/Repository/ffmpeg/8.1.2/platform-osx/bin`. Open **Connected** or **Advanced / Diagnostics** and look for **BUCK FFmpeg 8.1.2 · Tools available** to check the loaded library without rendering. This check confirms the helper and tool paths. The server copy is verified for each requested MP4. The encoder writes frame counts to a per-job progress file in its private temporary workspace. Nonnegative poll values are frame counts. Negative codes indicate checking the master (-1), verifying the review (-2), copying and checking bytes (-3), and successful completion (-4).

Premiere can retain the previous native library across a panel reload. For incompatible native changes, update the add-on filename in `src/connection/native-addon.ts` and the protocol in both the panel and C++ exports. Rebuild the native add-on for each target before packaging.

## Build on macOS

Requires Premiere 26.2+, UDT 2.2+, Xcode command-line tools, Bun, and Adobe's extracted UXP Hybrid Plugin SDK. The SDK is not vendored. Download it from the [Adobe Developer Console](https://developer.adobe.com/console/servicesandapis/ps).

From the repository root:

```sh
bun run build:native --sdk /absolute/path/to/uxp-hybrid-plugin-sdk
bun run build
bun run dev
```

The SDK root must contain `src/api` and `src/utilities`. Alternatively set `UXP_HYBRID_SDK` in your build shell. This is a compiler setting, unrelated to runtime launch variables.

The native build produces separate macOS arm64 and x64 binaries under `native/build`. Use `--arch arm64` or `--arch x64` for one architecture. Local binaries receive an ad-hoc development signature. Every Premiere build copies them to `dist/plugin/mac/<architecture>/` and generates manifest v6 with the add-on name and `enableAddon` permission.

Load `dist/plugin/manifest.json` in UDT. Native changes require unload/load; if Premiere retains the library, save your work and restart it. `bun run dev` watches JavaScript and compiled binaries. Run `build:native` after changing C++.

Only the browser preview (`dev:browser`, `build:browser`) works without native binaries.

## Runtime contract

The native function takes no arguments and returns only these nonempty keys:

| Launch variable | Panel use |
| --- | --- |
| `BUCK5_DAEMON_HOST` | Desktop API address |
| `BUCK5_BRIDGE_URL` | Desktop bridge address |
| `BUCK_SOFTWARE_ID` | Launch software ID, preserved as a string |
| `BUCK_PROJECT` | Launch production name |
| `BUCK_PROJECT_ID` | Launch production ID, preserved as a string |

The adapter validates addresses using the existing localhost-only policy. It rejects incomplete endpoint pairs instead of mixing inherited and saved addresses. C++ limits each value to 4096 bytes; TypeScript rejects control characters. The add-on does not log environment values.

Startup prefers a valid inherited endpoint pair over saved settings, without overwriting the saved manual connection. If environment values are absent, it uses the saved connection or allows manual entry. Invalid launch values or native call failures show a warning and allow fallback. Manifest/signature/library failures that prevent the whole plugin loading cannot be recovered from in JavaScript.

Publisher uses launch production metadata as its fixed production and validates the selected Edit/task against it. Workfiles retains its existing selection behavior. Clicking Connect or importing a connection file explicitly overrides the current session; a later panel load checks the inherited environment first.

When `BUCK_PROJECT` is present, Workfiles derives the project folder as `/buck/work/current/<project>` on macOS/Linux or `\\buck\\work\\current\\<project>` on Windows. It asks UXP for that existing folder with `getEntryWithUrl()` and stores a persistent grant. If the path is unavailable or permission is denied, the existing “Allow project folder” picker remains available. Publisher also opens this existing folder as its default media root and validates timeline dependencies against it.

Premiere must start as a new process through BUCK5 to inherit the intended variables. Activating an already-running process does not replace its environment. If Desktop restarts with different ports, Premiere retains its old values: update addresses manually, or save your work and relaunch Premiere through BUCK5. This provides initial discovery, not live discovery after a Desktop restart. The browser preview still uses manual connection settings.

## Verification

```sh
bun run test:native
bun test tests/launch-context.test.ts
bun run build
```

The native test compiles the actual C++ reader and executes it in child processes with populated, empty, unrelated, and oversized variables. It needs a compiler but no Adobe SDK. TypeScript tests cover precedence, malformed data, partial endpoint pairs, and fallback. Neither proves the SDK binding loads in Premiere.

Host acceptance, without saving/exporting any project:

1. Launch Premiere through BUCK5 with the five variables set.
2. Load `dist/plugin/manifest.json`. Confirm “Connection from Premiere’s BUCK5 launch” and the expected production/software values.
3. Confirm addresses match the launch and API, Bridge, and Tools connect without importing a file.
4. In the UDT console evaluate `(await require('buck5-environment-v5.uxpaddon')).readLaunchEnvironment()`. Only the allowed BUCK launch keys should be present. `BUCK5_PROJECT_ID` is accepted as an alias for `BUCK_PROJECT_ID`; conflicting values are rejected.
5. Launch Premiere without inherited BUCK5 values and verify saved/manual connection works.

## Distribution

`bun run package` creates `dist/release/<plugin-id>-<version>.ccx`. It rejects missing or mismatched native binaries. Only compiled architectures are included. A Windows build toolchain has not been added.

Local ad-hoc signatures are for development. Before artist deployment, sign and notarize macOS binaries with the team's Apple Developer ID, rebuild the Hybrid bundle to copy the signed binaries, then package and test installation on a clean machine. Marketplace submission requires all three architecture binaries; internal distribution can target a subset.

References: [Adobe Hybrid overview](https://developer.adobe.com/uxp/guides/how-to/hybrid-plugins/) and [build/packaging requirements](https://developer.adobe.com/uxp/guides/how-to/hybrid-plugins/build).
