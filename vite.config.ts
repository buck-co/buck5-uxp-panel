import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import solid from 'vite-plugin-solid';
import pkg from './package.json' with { type: 'json' };
import config from './uxp.config.ts';

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
function uxpAssets(): Plugin {
  return {
    name: 'uxp-assets',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: JSON.stringify(
          {
            manifestVersion: 5,
            id: config.id,
            name: config.name,
            version: pkg.version,
            main: 'index.html',
            host: config.host,
            entrypoints: [{ type: 'panel', ...config.panel }],
            requiredPermissions: config.requiredPermissions,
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
  return {
    base: './',
    resolve: {
      alias: {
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
      ...(browser ? [] : [uxpAssets()]),
    ],
    server: { host: '127.0.0.1', port: 5173, strictPort: true },
    build: browser
      ? { outDir: 'dist-browser' }
      : {
          rolldownOptions: { external: ['uxp', 'premierepro'] },
          outDir: 'dist',
          target: 'es2020',
          minify: false,
          sourcemap: mode === 'development',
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
