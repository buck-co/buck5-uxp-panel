---
name: buck5-package-style
description: Structure or review BUCK5 TypeScript and SolidJS packages, including Adobe UXP panels, in the style of buck5-desktop and the hosted Tools. Use for module boundaries, UI state, theme integration, build and tests.
---

# BUCK5 package conventions

Identify the runtime and the package that owns the change. Check its manifest, public entry, nearest instructions, neighboring feature and root workspace configuration. If available, consult the BUCK5 programming guide under `Documents/work/library/guides/buck5-programming-guide` (01, 02, 08 and 11). Treat reference checkouts as read-only when supplied for research.

## Choose the boundary

- Desktop owns Tauri windows, credentials, the reverse proxy and native handlers. Follow `buck5-desktop/src/routes/<feature>` and `src/shared/{contexts,handlers,libs,stores,ui,utils}`. Keep a helper within its feature until another feature needs it.
- A hosted Tool exposes a Solid page from `src/index.tsx`. Use the Tool SDK's provider and bridge contract. Mirror `buck5-tools-publisher/src/{components,contexts,store,types}`, adding `api` for domain queries as in LoaderDialog. Keep preview drivers separate from live work.
- An Adobe panel is a DCC peer. Put Adobe calls behind host adapters and keep the UXP renderer, entrypoints and permissions separate from browser preview. Avoid Tauri imports and iframe startup in the host bundle. Reuse the BUCK5 package layout without mounting Desktop dialogs in UXP.
- Keep generated clients independent of UI and host code. Wrap operations in small typed domain functions as in `buck5-client-api/src/api`. Inject a configured client when the host has its own endpoint or transport. Preserve generated envelopes and wire spelling. Regenerate from the approved schema, keeping hand-written adaptations outside generated files.

## Build and write

- Use Bun and the owning lockfile, Vite for apps, tsdown for shared libraries, strict TypeScript and Solid 1. Confirm the workspace's compiler and dependency pins before upgrading. BUCK5's new-app guide targets TypeScript 6 and Tailwind 4.
- For a new BUCK5 app, register the owned workspace explicitly and declare versioned Verdaccio dependencies on `@buck5/bridge`, `@buck5/client`, `@buck5/plugin-sdk` and `@buck5/ui-theme`. Verify exact client peers and Vite development exports. Use public exports. Reserve workspace references for owned code. Distinguish existing internal workspace conventions from the new-app rule. Prove any required UXP compatibility layer with fixtures.
- Follow local Biome settings. The reference uses two spaces, single quotes in TS, double quotes in JSX, semicolons and multiline trailing commas. Use PascalCase for components and types, camelCase for functions and values, uppercase snake case for constants. Prefer named helpers, type imports and narrow public entries. Narrow unknown input at boundaries.
- Type Solid views with `Component<Props>` or `ParentComponent<Props>`. Read reactive props through accessors. Use signals for input, memo/accessors for derived state, resources keyed by identity for queries and a store for nested updates. Colocate `FeatureContextProvider` and `useFeatureContext` in `FeatureContext.tsx`. Scope state to the correct window or session.
- Use `Show`, `For`, `Switch`, `classList` and `event.currentTarget`. Guard duplicate submits, capture the target, check identity after awaits, handle errors and clear pending state in `finally`. Register synchronous cleanup for owned listeners, timers and sockets. Release subscriptions that arrive after disposal.
- Use semantic colors from `@buck5/ui-theme/buck5-ui-theme.css`. In UXP, check generated tokens and supported CSS against the real renderer. Favor compact flex rows, explicit scrolling, native labels, keyboard access and visible error states. Test narrow docks and long names. Keep mock data visibly distinct.

## Review

Run scoped Bun tests and the owning package's typecheck, lint and relevant build scripts. Check aliases in both TypeScript and the bundler. For Adobe, distinguish browser, mocked UXP, native host and installed package evidence. Report pre-existing failures separately. Keep shared reference workspaces untouched.
