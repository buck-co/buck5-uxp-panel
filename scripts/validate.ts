import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { version } from '../package.json';
import config from '../uxp.config';
export async function validateBuild() {
  const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
  if (
    manifest.manifestVersion !== 5 ||
    manifest.id !== config.id ||
    manifest.version !== version ||
    manifest.host.app !== config.host.app ||
    manifest.entrypoints[0].id !== config.panel.id
  )
    throw new Error('Manifest does not match uxp.config.ts.');
  const html = await readFile(resolve('dist', manifest.main), 'utf8');
  const js = await readFile('dist/panel.js', 'utf8');
  await readFile('dist/panel.css');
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
