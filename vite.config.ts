import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import solid from 'vite-plugin-solid';
import pkg from './package.json' with { type: 'json' };
import { addonName, hybridAssets } from './scripts/hybrid-assets.ts';
import config from './uxp.config.ts';

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
function uxpAssets(hybrid: boolean): Plugin {
  let binaries: Awaited<ReturnType<typeof hybridAssets>> = [];
  return {
    name: 'uxp-assets',
    async buildStart() {
      if (hybrid) {
        binaries = await hybridAssets(path('./native/build'));
        for (const binary of binaries)
          this.addWatchFile(path(`./native/build/${binary.fileName}`));
      }
    },
    generateBundle() {
      for (const binary of binaries)
        this.emitFile({ type: 'asset', ...binary });
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: JSON.stringify(
          {
            manifestVersion: hybrid ? 6 : 5,
            id: config.id,
            name: config.name,
            version: pkg.version,
            main: 'index.html',
            host: hybrid
              ? { ...config.host, minVersion: '26.2.0' }
              : config.host,
            ...(hybrid ? { addon: { name: addonName } } : {}),
            entrypoints: [{ type: 'panel', ...config.panel }],
            requiredPermissions: {
              ...config.requiredPermissions,
              ...(hybrid ? { enableAddon: true } : {}),
            },
          },
          null,
          2,
        ),
      });
      this.emitFile({
        type: 'asset',
        fileName: 'index.html',
        source:
          '<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="panel.css"></head><body><script src="panel.js"></script></body></html>',
      });
    },
  };
}
export default defineConfig(({ mode }) => {
  const browser = mode === 'browser';
  const hybrid = mode === 'hybrid';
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
  if (localTemplates && !['development', 'browser', 'hybrid'].includes(mode))
    throw new Error(
      'Local templates require development, browser, or hybrid mode.',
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
          hybrid
            ? './src/connection/native-environment.ts'
            : './src/connection/environment-empty.ts',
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
      ...(browser ? [] : [uxpAssets(hybrid)]),
    ],
    server: { host: '127.0.0.1', port: 5173, strictPort: true },
    build: browser
      ? { outDir: localTemplates ? 'dist-browser-local' : 'dist-browser' }
      : {
          rolldownOptions: { external: ['uxp', 'premierepro', addonName] },
          outDir: localTemplates
            ? hybrid
              ? 'dist-hybrid-local'
              : 'dist-local'
            : hybrid
              ? 'dist-hybrid'
              : 'dist',
          target: 'es2020',
          minify: false,
          sourcemap: mode === 'development' || hybrid,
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
