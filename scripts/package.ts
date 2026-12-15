import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { type Zippable, zipSync } from 'fflate';
import { version } from '../package.json';
import { addonName, reviewProtocol } from '../src/connection/native-addon';
import config from '../uxp.config';
import { macFiles } from './mac-files';
import { outputs } from './outputs';
import { validateBuild } from './validate';

if (process.env.BUCK5_TEMPLATE_PROVIDER === 'local')
  throw new Error('Do not package a build that uses local Edit templates.');
const directory = outputs.plugin;
await validateBuild(directory);
if (!/^[a-zA-Z0-9._-]+$/.test(config.id))
  throw new Error('Plugin ID must be safe as a filename.');
const files: Record<string, Uint8Array> = {};
async function collect(current: string) {
  for (const item of await readdir(current, { withFileTypes: true })) {
    const path = join(current, item.name);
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
const beta = Bun.argv.includes('--beta');
const suffix = beta
  ? '-macos'
  : Bun.argv.includes('--pilot')
    ? '-publish-pilot'
    : '';
const base = `${outputs.release}/${config.id}-${version}${suffix}`;
const output = `${base}.ccx`;
const archive: Zippable = {};
if (beta) {
  if (
    macFiles.some((name) => !files[name]) ||
    Object.keys(files).length !== macFiles.length
  )
    throw new Error(
      'Expected only panel assets, ProRes presets and both macOS add-ons.',
    );
  for (const name of macFiles) {
    const data = files[name];
    const native = name.endsWith('.uxpaddon');
    if (native) {
      const binary = Buffer.from(data);
      if (
        !binary.includes(reviewProtocol) ||
        !binary.includes(`@rpath/${addonName}`)
      )
        throw new Error(`Rebuild the native helper for ${name}.`);
    }
    archive[name] = [
      data,
      { os: 3, attrs: (native ? 0o100755 : 0o100644) << 16 },
    ];
  }
  const kit: Zippable = { 'README.txt': await readFile('docs/BETA.txt') };
  for (const [name, file] of Object.entries(archive))
    kit[`BUCK5 Beta/${name}`] = file;
  await writeFile(`${base}.zip`, zipSync(kit));
  console.log(`Created ${base}.zip for internal UXP Developer Tool testing.`);
}
await writeFile(output, zipSync(beta ? archive : files));
console.log(
  `Created ${output}. Development archive only. See docs/MACOS_DISTRIBUTION.md for artist releases.`,
);
