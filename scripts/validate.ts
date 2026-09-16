import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { version } from '../package.json';
import config from '../uxp.config';
import { addonName, hybridAssets } from './hybrid-assets';
export async function validateBuild(directory = 'dist', hybrid = false) {
  const manifest = JSON.parse(
    await readFile(resolve(directory, 'manifest.json'), 'utf8'),
  );
  if (
    manifest.manifestVersion !== (hybrid ? 6 : 5) ||
    manifest.id !== config.id ||
    manifest.version !== version ||
    manifest.host.app !== config.host.app ||
    manifest.entrypoints[0].id !== config.panel.id ||
    manifest.host.minVersion !== (hybrid ? '26.2.0' : config.host.minVersion)
  )
    throw new Error('Manifest does not match uxp.config.ts.');
  const html = await readFile(resolve(directory, manifest.main), 'utf8');
  const js = await readFile(resolve(directory, 'panel.js'), 'utf8');
  await readFile(resolve(directory, 'panel.css'));
  if (hybrid) {
    if (
      manifest.addon?.name !== addonName ||
      manifest.requiredPermissions?.enableAddon !== true ||
      !js.includes(addonName)
    )
      throw new Error('Hybrid manifest or native integration missing.');
    const assets = await hybridAssets(directory);
    console.log(
      `Hybrid architectures: ${assets.map((asset) => asset.fileName.split('/').slice(0, 2).join('/')).join(', ')}`,
    );
  } else if (
    manifest.addon ||
    manifest.requiredPermissions?.enableAddon ||
    js.includes(addonName)
  ) {
    throw new Error('Native add-on unexpectedly included in standard build.');
  }
  if (
    /type=["']module|localhost|127\.0\.0\.1/.test(html) ||
    /@vite\/client|document\.createElement\(["']template["']\)/.test(js)
  )
    throw new Error('Browser-only runtime found in UXP build.');
  if (!js.includes('premierepro') || !js.includes('entrypoints.setup'))
    throw new Error('Host integration missing.');
  console.log('UXP build validated.');
}
if (import.meta.main) {
  const hybrid = process.argv.includes('--hybrid');
  await validateBuild(hybrid ? 'dist-hybrid' : 'dist', hybrid);
}
