# BUCK5 bridge source snapshot

Internal source from BUCK5 `packages/buck5-bridge` version 0.13.3, inspected 2026-09-12. `src/lib` is copied unchanged. The local package manifest exposes only the headless helpers and types so the standard Solid DOM component cannot enter the native UXP bundle.

The panel's session adapter supplies deadlines, disposal, and safe request handling around the shared package. No change is made to Desktop's wire protocol. This internal snapshot should become a versioned upstream headless export when the shared package is released; do not publish BUCK's proprietary source to a public registry.
