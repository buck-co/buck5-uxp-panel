import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';
import { version } from '../package.json';
import config from '../uxp.config';
import { validateBuild } from './validate';

const hybrid = process.argv.includes('--hybrid');
const directory = hybrid ? 'dist-hybrid' : 'dist';
await validateBuild(directory, hybrid);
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
await mkdir('release', { recursive: true });
const output = `release/${config.id}-${version}${hybrid ? '-hybrid' : ''}.ccx`;
await writeFile(output, zipSync(files));
console.log(
  `Created ${output}. Verify installation with Creative Cloud before distribution.`,
);
