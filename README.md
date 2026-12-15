# BUCK5 Premiere UXP panel

**Internal macOS beta** — [Developer testing](docs/BETA.txt) · [Private artist distribution](docs/MACOS_DISTRIBUTION.md). The current panel exports versioned OTIO and MOV files with optional dependency scanning and MP4 reviews per sequence. See [Desktop Publisher steps](docs/Publishing-steps.md) for progress reporting. Aquarium access for export is read-only. Rehearsal is disabled. Media Encoder starts its entire queue by default.

Build both native architectures with `bun run build:native --sdk /path/to/uxp-hybrid-plugin-sdk`, then run `bun run package:beta`. The ZIP in `dist/release` contains the developer-loadable plugin and instructions. The CCX is a packaging candidate with development signatures. Studio deployment requires separate signing and installation checks.

Native launch discovery is included in all Premiere builds. See the [native add-on setup](docs/HYBRID_ADDON.md) for building the required binaries with Adobe’s SDK. Browser preview remains available without native binaries.

A Bun + Vite + SolidJS + TypeScript panel that connects Premiere to BUCK5 Desktop. Native UXP panel, a browser preview with sample data, and a central plugin config. No CEP bridge, ExtendScript, webview, or local development server inside the shipped plugin.

The [BUCK5 implementation plan](IMPLEMENTATION_PLAN.md) covers the Desktop bridge architecture, Publisher workflow, UXP API client parity, remaining tool integrations, delivery milestones, and acceptance criteria. The connection layer, UXP API client, and Premiere Open/Save drivers are implemented. See [Open/Save usage and validation](docs/WORKFILES.md) for the Shot mapping, folder access, native test results, and Desktop limitations. The [Publish pilot](docs/PUBLISH_PILOT.md) includes saved mappings, one ProRes master, FFmpeg review creation and Desktop-driven Aquarium registration. Native host and server acceptance remain open. See [connection validation](docs/CONNECTION_VALIDATION.md) for tested behavior and remaining distribution checks.

## Quick start

Requirements: Bun 1.3.14+, Premiere Pro 26.2+, Adobe UXP Developer Tool (UDT), available through Creative Cloud, and BUCK network access. `bunfig.toml` installs `@buck5/bridge` and `@buck5/ui-theme` from BUCK's internal registry (`verdaccio.pipeline.nyc.k8s.buck.local`). `@buck5/uxp-client` is the local UXP build of `@buck5/client`, because the published client's transport doesn't run in Premiere.

```sh
bun install --frozen-lockfile
bun run dev
```

After the first build, enable developer mode in Premiere's plugin preferences (restart if requested). In UDT, choose **Add Plugin**, select `dist/plugin/manifest.json`, then **Load** (or run `bun run reload` with UDT open). Open **BUCK5** from Premiere's plugin panel menu. Open a project and click **Refresh project** to read its name and active sequence.

`bun run dev` watches, writes `dist/plugin/`, and reloads the panel in Premiere through UDT after every successful rebuild (set `BUCK5_NO_RELOAD=1` to turn that off). If UDT or Premiere isn't running it just prints a warning. `bun run logs` reloads once and streams the panel's console to your terminal. This intentionally uses a disk build rather than Vite's browser HMR client in UXP. Restart the watch command after editing build or plugin configuration; unload and load the plugin again after manifest changes.

For UI work without Premiere:

```sh
bun run dev:browser
```

Open http://127.0.0.1:5173. The preview notice identifies sample Premiere project data; Desktop connection requests still use the actual configured service. The preview uses the same JSX compiler and renderer, with a mock host adapter. Browser CSS support is broader than UXP, so always finish testing inside Premiere. Solid state is reset on browser reload; Solid Refresh is disabled for the custom renderer.

## Connect to BUCK5 Desktop

1. Start BUCK5 Desktop and sign in.
2. Launch Premiere from the production in BUCK5 Desktop. If Premiere is already running, quit it first so it inherits the current launch environment.
3. Open the BUCK5 panel. It automatically reads the API and bridge endpoints and production context from the native launch adapter and connects.
4. Advanced / Diagnostics contains connection status, a tool-room check, and optional manual/import overrides for debugging.

The API client is owned by `@buck5/uxp-client`, this repository's UXP-compatible adaptation of `@buck5/client`. Desktop assigns dynamic ports and provides `BUCK5_DAEMON_HOST` and `BUCK5_BRIDGE_URL` at launch; the upstream bridge transport itself requires a URL, and Desktop's Tauri discovery commands cannot run inside Premiere. Fresh launch endpoints take precedence over saved diagnostic overrides. After restarting Desktop, quit Premiere and relaunch it through BUCK5 to inherit the new ports. The panel does not guess ports. Every Premiere build includes the native add-on and manifest v6.

All accepted addresses are normalized to `localhost`. Native tests found that `127.0.0.1` did not match the permission allowlist in Premiere 26.5, while `localhost` worked on dynamic ports with a narrow manifest allowlist. The panel never needs an `all` network permission. API and WebSocket ports are separate fields.

A failed connection retries up to five times with bounded backoff. Disconnect stops retries. The panel checks `/status`, `/auth/profile`, and Desktop launcher presence only when connecting or reconnecting. There is no recurring HTTP or bridge polling while connected. Socket errors and disconnections trigger recovery; launcher departures while the bridge socket stays open are discovered through subsequent tool use. No publish or export commands are replayed.

## Open and Save workfiles

The beta shows only Publish. Open, Save and Load remain in development. Use Premiere to open the project before selecting sequences.

## Server export beta

Select Premiere sequences, refresh the dock and choose **Set up sequences**. Save the Creative, Edit and Task assignments before opening Desktop Publisher. Use a sandbox workfile for the first test. **Export to server** opens Desktop for validation and execution. The panel reads mapping and version history from Aquarium. All requested output files stay on the server.

## Commands

| Command | Purpose |
| --- | --- |
| `bun run dev` | Watch build to `dist/plugin/`; auto-reload in Premiere via UDT |
| `bun run dev:browser` | Browser preview using mock project data |
| `bun run reload` | Load `dist/plugin/` into Premiere via UDT |
| `bun run logs` | Reload, then stream the panel console to the terminal |
| `bun run build` | Typecheck, build `dist/plugin/`, validate emitted files |
| `bun run build:browser` | Build standalone preview to `dist/browser/` |
| `bun run build:native` | Compile the native add-on (needs the Adobe Hybrid SDK) |
| `bun run test` | Run tests |
| `bun run check` | Build, tests, and Biome checks |
| `bun run format` | Apply Biome formatting and safe fixes |
| `bun run package` | Fresh build and CCX archive in `dist/release/` |
| `bun run clean` | Delete `dist/` |
| `bun run diag:desktop` | Write the current macOS Desktop endpoint file |
| `bun run generate:client` | Regenerate all API operations/types and adapt the UXP transport |
| `bun run compare:client -- /path/to/buck5-client/src/buck-client` | Compare all requests and model types to the original client without network writes |
| `bun run diag:connection` | Build the optional native debugger smoke-test module after a normal build |
| `bun run diag:workfiles` | Build optional Desktop-dialog and temporary Premiere project checks |
| `bun run test:fixture` | Start an isolated local API transport fixture |

Dependencies are pinned through the included Bun lockfile. Bun is a development tool here; it does not run inside Adobe. Dependencies intended for Node/Bun cannot automatically run in UXP.

## Structure

```text
uxp.config.ts            Plugin identity, host version, panel sizes, permissions
vite.config.ts          Shared compiler; distinct UXP and browser outputs
src/client/             Solid components and conservative UXP CSS
src/client/index.tsx    UXP panel lifecycle and Solid disposal
src/client/browser.tsx  Browser mount
src/host/premiere.ts    Native Premiere API adapter
src/host/mock.ts        Browser-only sample data
src/host/types.ts       App contract and narrow native API definitions
src/runtime/renderer.ts Solid universal renderer over DOM primitives
src/connection/         Endpoint validation, bridge sessions, lifecycle and settings
src/workfiles/          Open/Save bridge driver, Premiere adapter and folder permissions
src/publisher/          Sequence/context inspection, test export and the Desktop Publisher driver (publisher.ts)
packages/buck5-uxp-client/ Pinned schema, generated SDK/types and native transport
scripts/               Build validation and CCX packaging
tests/                 Renderer and emitted-bundle integration tests
```

## Panel configuration

1. Keep the private beta ID `com.buck5.premiere.beta` stable in `uxp.config.ts` so updates target the same installation. Increment the release version in `package.json` for each distributed build.
2. Replace `src/client/App.tsx` with your tool UI. Import components, signals, stores, and control flow from Solid as usual. Put host operations behind `@host`; extend the corresponding types and mock together.
3. Add assets under `public/` and reference them using relative paths. Add your own plugin/panel icons to the config before distribution if needed.
4. Keep network permissions restricted to localhost. Filesystem access uses the UXP picker and private plugin data folder for connection settings.

The `src/client` / `src/host` split and central config follow the supplied CEP starter. Host files now run in the same UXP JavaScript runtime as the UI. There is no `evalScript`, ZXP signing, CEP symlink, or separate ExtendScript compilation step.

Premiere writes use its own actions, locking, and transaction APIs; Photoshop's `executeAsModal` pattern does not apply. Workfile operations use the native Project save/open/create methods; reads of project and sequence state remain available. The Desktop connection owns/disposes its sockets, pending requests, connection deadlines, and retry timers.

## Solid and UXP constraints

This uses Solid's official universal compiler mode with a small local renderer. It creates nodes directly, avoiding browser template cloning and event delegation assumptions. Ordinary JSX children, reactive text/attributes, `Show`, `For`, refs, event listeners, `classList`, and inline style objects are supported. Use CSS property names such as `background-color` in style objects. Treat style/class objects as immutable when updating them.

Use callback events (`onClick={handler}`), Solid tuple handlers, or `on:eventName` for case-sensitive native events. Event handlers are replaced rather than accumulated. `innerHTML` is deliberately rejected. Keep `class` for static classes and use `classList` for separate dynamic classes.

This is a focused renderer, not full parity with `solid-js/web`: Portal, browser routers, hydration, delegated/capture event modifiers, SVG-heavy icon packages, and third-party components compiled to the standard DOM renderer need separate adaptation and testing. Browser typings still describe more JSX than UXP supports. Start with the provided HTML elements and flex-based CSS; do not assume Tailwind preflight, CSS grid, web fonts, or arbitrary browser component libraries will work.

To add another Adobe host, supply its own adapter, native external module, and host-specific manifest/config. Build and test a separate plugin artifact for that host. Changing a manifest host name alone does not port host operations. After Effects compatibility from the CEP starter is not carried over.

## Private BUCK distribution

```sh
bun run package
```

This creates a local development archive in `dist/release`. For artists, follow the [private macOS release guide](docs/MACOS_DISTRIBUTION.md). The release command submits the two signed macOS helpers to Apple for notarization. The CCX stays internal to BUCK. After a clean-Mac installation test, share the verified installer and instructions from `dist/artist` through a BUCK-only location. Artists install through Creative Cloud Desktop. No Adobe Marketplace submission is needed.

## Validation and remaining host checks

Automated tests execute the actual compiled UXP bundle with mock native modules and a DOM implementation. They cover initial loading, repeated create/destroy, button-driven reactive updates, no project/sequence, host errors and recovery, event replacement, property resets, and disposal during pending work. The test DOM explicitly rejects template creation. These checks are not an Adobe runtime emulator.

Before calling a release host-verified, check in Premiere:

- Load, dock, resize, hide/reopen, unload and reload the panel.
- Refresh with no project, a project without a sequence, and an active sequence.
- Switch projects and confirm refresh reads the current project.
- Confirm appearance in your preferred host theme and at minimum panel size.
- Reload a watched build, then install the packaged CCX in a clean session.

Native loading, saved-settings reconnection, API authentication, launcher discovery, dedicated-room messaging, and all 149 generated API operations against a local fixture were verified in Premiere 26.5 on macOS. Clean CCX installation, other Premiere versions, Windows, and visual dock/resize/theme checks remain distribution checks.

## References

- [Bolt UXP](https://github.com/hyperbrew/bolt-uxp): reference for UXP build/development conventions; this is an independent minimal starter, not a Bolt fork.
- [Solid universal renderer](https://github.com/solidjs/solid/tree/main/packages/solid/universal)
- [Premiere UXP getting started](https://developer.adobe.com/premiere-pro/uxp/plugins/)
- [Premiere Project API](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/project/)
- [UXP manifest concepts](https://developer.adobe.com/uxp/guides/explanation/concepts/manifest/)
- [Adobe packaging guide](https://developer.adobe.com/premiere-pro/uxp/plugins/distribution/package/)
