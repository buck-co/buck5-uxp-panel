import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { version } from '../package.json';
import { masterFiles } from '../src/publisher/masters';
import config from '../uxp.config';
import { addonName, hybridAssets } from './hybrid-assets';
import { outputs } from './outputs';
export async function validateBuild(directory: string = outputs.plugin) {
  const manifest = JSON.parse(
    await readFile(resolve(directory, 'manifest.json'), 'utf8'),
  );
  if (
    manifest.manifestVersion !== 6 ||
    manifest.id !== config.id ||
    manifest.version !== version ||
    manifest.host.app !== config.host.app ||
    manifest.entrypoints[0].id !== config.panel.id ||
    manifest.host.minVersion !== config.host.minVersion
  )
    throw new Error('Manifest does not match uxp.config.ts.');
  const html = await readFile(resolve(directory, manifest.main), 'utf8');
  const js = await readFile(resolve(directory, 'panel.js'), 'utf8');
  await readFile(resolve(directory, 'panel.css'));
  if (
    manifest.addon?.name !== addonName ||
    manifest.requiredPermissions?.enableAddon !== true ||
    !js.includes(addonName)
  )
    throw new Error('Hybrid manifest or native integration missing.');
  for (const name of Object.values(masterFiles)) {
    const preset = await readFile(resolve(directory, 'presets', name), 'utf8');
    if (
      !preset.includes('<DoAudio>true</DoAudio>') ||
      !preset.includes('<DoVideo>true</DoVideo>')
    )
      throw new Error(`Expected audio and video in ${name}`);
  }
  const assets = await hybridAssets(directory);
  console.log(
    `Hybrid architectures: ${assets.map((asset) => asset.fileName.split('/').slice(0, 2).join('/')).join(', ')}`,
  );
  if (
    /type=["']module|localhost|127\.0\.0\.1/.test(html) ||
    /@vite\/client|document\.createElement\(["']template["']\)/.test(js)
  )
    throw new Error('Browser-only runtime found in UXP build.');
  if (!js.includes('premierepro') || !js.includes('entrypoints.setup'))
    throw new Error('Host integration missing.');
  console.log('UXP build validated.');
}
if (import.meta.main) await validateBuild();
