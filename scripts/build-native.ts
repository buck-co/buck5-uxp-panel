import { mkdir, rename, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { addonName } from '../src/connection/native-addon';

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    sdk: { type: 'string' },
    arch: { type: 'string', default: 'all' },
  },
});
const sdkInput = values.sdk ?? process.env.UXP_HYBRID_SDK;
if (!sdkInput)
  throw new Error(
    'Adobe UXP Hybrid SDK is required. Run bun run build:native --sdk /path/to/sdk, or set UXP_HYBRID_SDK. See docs/HYBRID_ADDON.md.',
  );
if (process.platform !== 'darwin' && process.platform !== 'win32')
  throw new Error('Use macOS or an x64 Windows Developer Command Prompt.');
const sdk = resolve(sdkInput);
const api = resolve(sdk, 'src/api');
const utilities = resolve(sdk, 'src/utilities');
for (const path of [
  resolve(api, 'UxpAddonShared.h'),
  resolve(utilities, 'UxpAddon.h'),
  resolve(utilities, 'UxpAddon.cpp'),
]) {
  if (!(await stat(path).catch(() => null))?.isFile())
    throw new Error(
      `Missing Adobe SDK file: ${path}. --sdk must point to the extracted SDK root.`,
    );
}
const architectures = values.arch === 'all' ? ['arm64', 'x64'] : [values.arch];
if (architectures.some((arch) => !['arm64', 'x64'].includes(arch)))
  throw new Error('Use --arch arm64, x64, or all.');
const utilitySources = ['UxpAddon.cpp', 'UxpValue.cpp', 'UxpTask.cpp'].map(
  (name) => resolve(utilities, name),
);
async function run(command: string[]) {
  const process = Bun.spawn(command, { stdout: 'inherit', stderr: 'inherit' });
  if ((await process.exited) !== 0) throw new Error(`${command[0]} failed.`);
}
if (process.platform === 'win32') {
  if (values.arch === 'arm64' || process.arch !== 'x64')
    throw new Error('Windows requires an x64 developer environment.');
  const directory = resolve('native/build/win/x64');
  await mkdir(directory, { recursive: true });
  const output = resolve(directory, addonName);
  await run([
    'cl.exe',
    '/nologo',
    '/std:c++17',
    '/EHsc',
    '/MD',
    '/LD',
    '/DNDEBUG',
    '/D_WINDOWS',
    '/D_USRDLL',
    '/DNOMINMAX',
    '/utf-8',
    '/I',
    api,
    '/I',
    utilities,
    `/Fo${directory}\\`,
    resolve('native/src/addon.cpp'),
    ...utilitySources,
    '/link',
    '/MACHINE:X64',
    `/OUT:${output}`,
    `/IMPLIB:${output}.lib`,
  ]);
  console.log(`Built ${output}`);
} else
  for (const arch of architectures) {
    const directory = resolve('native/build/mac', arch);
    await mkdir(directory, { recursive: true });
    const output = resolve(directory, addonName);
    const temporary = `${output}.tmp`;
    await run([
      '/usr/bin/xcrun',
      'clang++',
      '-std=c++17',
      '-dynamiclib',
      '-install_name',
      `@rpath/${addonName}`,
      '-fPIC',
      '-arch',
      arch === 'x64' ? 'x86_64' : 'arm64',
      '-mmacosx-version-min=12.0',
      '-I',
      api,
      '-I',
      utilities,
      '-I',
      resolve('native/src'),
      resolve('native/src/addon.cpp'),
      ...utilitySources,
      '-framework',
      'Foundation',
      '-o',
      temporary,
    ]);
    // Local development signature. Distribution requires Developer ID signing/notarization.
    await run(['/usr/bin/codesign', '--force', '--sign', '-', temporary]);
    await rename(temporary, output);
    console.log(`Built ${output}`);
  }
