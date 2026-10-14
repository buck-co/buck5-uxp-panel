import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';
import { version } from '../package.json';
import config from '../uxp.config';
import { outputs } from './outputs';
import { validateBuild } from './validate';

if (process.env.BUCK5_TEMPLATE_PROVIDER === 'local')
  throw new Error('Do not package a build that uses local Edit templates.');
const directory = outputs.plugin;
await validateBuild(directory);
if (!/^[a-zA-Z0-9._-]+$/.test(config.id))
  throw new Error('Plugin ID must be safe as a filename.');
const files: Record<string, Uint8Array> = {};
async function collect(directory: string) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) await collect(path);
    else if (
      item.isFile() &&
      !item.name.endsWith('.map') &&
      !item.name.startsWith('.')
    )
      files[relative(directory, path).split('\\').join('/')] =
        await readFile(path);
  }
}
await collect(directory);
await mkdir(outputs.release, { recursive: true });
const output = `${outputs.release}/${config.id}-${version}.ccx`;
await writeFile(output, zipSync(files));
console.log(
  `Created ${output}. Verify installation with Creative Cloud before distribution.`,
);
