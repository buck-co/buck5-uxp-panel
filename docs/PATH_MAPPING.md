# BUCK namespace path mapping

On this Mac, the confirmed aliases are:

```text
/System/Volumes/Data/buck → /buck
```

The shared, runtime-independent implementation is [src/paths.ts](../src/paths.ts). `canonicalPath` chooses `/buck` as logical identity; `samePath` compares identities and `pathRelativeTo` checks directory containment. Prefix matching includes a directory boundary, so `/System/Volumes/Data/buck-other` does not match. Case is preserved, traversal/control characters are rejected, and Windows/UNC paths retain their roots. Other Data-volume paths and `/Volumes/work` are not implicitly mapped to `/buck`.

Publisher media/proxy validation, source binding, preset/output selection comparisons, API workfile resolution, and Open/Save project paths and folder traversal now use this shared mapping. The selected UXP entries and persistent grants retain their native paths. Recognizing a path alias does not grant filesystem access or relocate/relink media.

The panel displays the mapped media root. Rehearsal failure replies include the selected root, mapped root, and mapped outside-media path; the captured root is also carried in `premiereRehearsal` bridge context. A Desktop rehearsal captures its settings at launch. Reopen it after changing the media root or other selections in the panel.

## Desktop handoff

This change is delivered in the UXP panel, not in the sibling BUCK5 Desktop application. The module has no UXP/Node/Tauri dependencies and can move into a shared BUCK5 package. Desktop Open/Save, Publisher, Exports Manager, Breakdown, and path/template API wrappers should use the same confirmed alias definitions and boundary-aware comparisons. Keep original paths for diagnostics and native file access; do not add broad mount aliases without verifying them and preserving each runtime's filesystem permissions.

## Verification on 2026-09-14

Read-only filesystem checks confirmed `/buck` resolves to `/System/Volumes/Data/buck` and both are the same directory. A native audit of the current timeline, using the selected root `/System/Volumes/Data/buck/work/current/POST_SANDBOX/Production/shots`, accepted six POST_SANDBOX media paths. Only `VW_6240x2700_GENERIC_Sneaky.mp4` remained outside: it maps to a path in `BAMBOO_CRATER_LAKE_APLCA-L0140`. This is a different production, not an alias mismatch. No media was changed. See [path-mapping-evidence.json](path-mapping-evidence.json).

The earlier seven-file failure log did not retain its captured root, so its exact comparison cannot be reconstructed from that log alone. The new diagnostics retain both roots to distinguish an older dialog selection, an overly narrow folder, and an actual outside-project dependency.

All 47 automated tests pass, including both alias directions for dependency checks and UXP-granted Open/Save access, collisions, distinct mount/project boundaries, invalid paths, and Publisher regressions.
