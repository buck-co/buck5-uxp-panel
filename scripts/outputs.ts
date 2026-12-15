/** All build output lives under dist/ so there is one folder to ignore and clean. */
export const outputs = {
  /** The Premiere plugin. Load dist/plugin/manifest.json in UDT. */
  plugin: 'dist/plugin',
  /** Standalone browser preview. */
  browser: 'dist/browser',
  /** Packaged .ccx archives. */
  release: 'dist/release',
} as const;
