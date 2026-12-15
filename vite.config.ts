import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import solid from 'vite-plugin-solid';
import pkg from './package.json' with { type: 'json' };
import { addonName, hybridAssets } from './scripts/hybrid-assets.ts';
import { outputs } from './scripts/outputs.ts';
import { reloadPlugin } from './scripts/udt.ts';
import { masterFiles } from './src/publisher/masters.ts';
import config from './uxp.config.ts';

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
/** Every Premiere build is a Hybrid plugin: manifest v6 plus the native add-on. */
function uxpAssets(): Plugin {
  let binaries: Awaited<ReturnType<typeof hybridAssets>> = [];
  return {
    name: 'uxp-assets',
    async buildStart() {
      binaries = await hybridAssets(path('./native/build'));
      for (const binary of binaries)
        this.addWatchFile(path(`./native/build/${binary.fileName}`));
    },
    generateBundle() {
      for (const name of Object.values(masterFiles)) {
        const fileName = `presets/${name}`;
        this.emitFile({
          type: 'asset',
          fileName,
          source: readFileSync(path(`./assets/${fileName}`)),
        });
      }
      for (const binary of binaries)
        this.emitFile({ type: 'asset', ...binary });
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: JSON.stringify(
          {
            manifestVersion: 6,
            id: config.id,
            name: config.name,
            version: pkg.version,
            main: 'index.html',
            host: config.host,
            addon: { name: addonName },
            entrypoints: [{ type: 'panel', ...config.panel }],
            requiredPermissions: {
              ...config.requiredPermissions,
              enableAddon: true,
            },
          },
          null,
          2,
        ),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'index.html',
        source: `<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="panel.css"></head><body><script src="panel.js"></script></body></html>`,
      });
    },
  };
}
/** In watch mode, reload the panel in Premiere after each successful rebuild. */
function reloadAfterWatch(): Plugin {
  let watching = false;
  return {
    name: 'udt-reload',
    buildStart() {
      watching = this.meta.watchMode;
    },
    async closeBundle(error) {
      if (!watching || error || process.env.BUCK5_NO_RELOAD) return;
      await reloadPlugin().then(
        (message) => console.log(`[udt] ${message}`),
        (failure) => console.warn(`[udt] ${failure.message}`),
      );
    },
  };
}
export default defineConfig(({ mode }) => {
  const browser = mode === 'browser';
  const localTemplates = process.env.BUCK5_TEMPLATE_PROVIDER === 'local';
  const publisherDevelopment =
    mode === 'development' || process.argv.includes('--watch');
  const stepDelayMs = publisherDevelopment
    ? Number(process.env.BUCK5_PUBLISHER_STEP_DELAY_MS ?? 1000)
    : 0;
  if (!Number.isInteger(stepDelayMs) || stepDelayMs < 0 || stepDelayMs > 10000)
    throw new Error(
      'BUCK5_PUBLISHER_STEP_DELAY_MS must be an integer from 0 to 10000.',
    );
  return {
    define: {
      'import.meta.env.VITE_PUBLISHER_STEP_DELAY_MS': JSON.stringify(
        String(stepDelayMs),
      ),
      'import.meta.env.VITE_LOCAL_TEMPLATES': JSON.stringify(
        String(localTemplates),
      ),
    },
    base: './',
    resolve: {
      alias: {
        '@launch-environment': path(
          browser
            ? './src/connection/environment-empty.ts'
            : './src/connection/native-environment.ts',
        ),
        '@rehearsal-host': path(
          browser
            ? './src/publisher/browser.ts'
            : './src/publisher/rehearsal-native.ts',
        ),
        '@publisher-host': path(
          browser
            ? './src/publisher/browser.ts'
            : './src/publisher/premiere.ts',
        ),
        '@publisher-files': path(
          browser ? './src/publisher/browser.ts' : './src/publisher/files.ts',
        ),
        '@workfile-host': path(
          browser
            ? './src/workfiles/browser.ts'
            : './src/workfiles/premiere.ts',
        ),
        '@workfile-access': path(
          browser ? './src/workfiles/browser.ts' : './src/workfiles/access.ts',
        ),
        '@': path('./src'),
        '@uxp-renderer': path('./src/runtime/renderer.ts'),
        '@settings': path(
          browser
            ? './src/connection/settings-browser.ts'
            : './src/connection/settings.ts',
        ),
        '@host': path(
          browser ? './src/host/mock.ts' : './src/host/premiere.ts',
        ),
      },
    },
    plugins: [
      solid({
        hot: false,
        solid: { generate: 'universal', moduleName: '@uxp-renderer' },
      }),
      ...(browser ? [] : [uxpAssets(), reloadAfterWatch()]),
    ],
    server: { host: '127.0.0.1', port: 5173, strictPort: true },
    build: browser
      ? { outDir: outputs.browser, emptyOutDir: true }
      : {
          rolldownOptions: { external: ['uxp', 'premierepro', addonName] },
          outDir: outputs.plugin,
          emptyOutDir: true,
          target: 'es2020',
          minify: false,
          // Packaging excludes maps; keep them for UDT debugging.
          sourcemap: true,
          lib: {
            entry: path('./src/client/index.tsx'),
            name: 'SolidPanel',
            formats: ['cjs'],
            fileName: () => 'panel.js',
            cssFileName: 'panel',
          },
        },
  };
});
