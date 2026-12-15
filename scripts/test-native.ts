import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { addonName } from '../src/connection/native-addon';

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { sdk: { type: 'string' } },
});
const sdk = values.sdk ?? process.env.UXP_HYBRID_SDK;

await mkdir('native/build/tests', { recursive: true });
const output = resolve('native/build/tests/environment');
const compiler = Bun.spawn(
  [
    'c++',
    '-std=c++17',
    '-Wall',
    '-Wextra',
    '-Werror',
    '-I',
    'native/src',
    'native/tests/environment.cpp',
    '-o',
    output,
  ],
  { stdout: 'inherit', stderr: 'inherit' },
);
if (await compiler.exited)
  throw new Error('Native environment test compilation failed.');
const full = {
  BUCK5_DAEMON_HOST: 'http://localhost:49356',
  BUCK5_BRIDGE_URL: 'ws://localhost:49341',
  BUCK_SOFTWARE_ID: '493374941',
  BUCK_PROJECT: 'POST_SANDBOX',
  BUCK_PROJECT_ID: '493268704',
  BUCK5_PROJECT_ID: '493268704',
  UNRELATED_SECRET: 'must-not-be-returned',
};
for (const [scenario, env] of [
  ['full', full],
  ['empty', { BUCK_PROJECT: '', UNRELATED_SECRET: 'must-not-be-returned' }],
  ['oversize', { BUCK_PROJECT: 'x'.repeat(4097) }],
] as const) {
  const child = Bun.spawn([output, scenario], {
    env,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (await child.exited)
    throw new Error(`Native environment scenario failed: ${scenario}`);
  console.log(`Passed: ${scenario}`);
}
if (sdk) {
  if (process.platform !== 'darwin')
    throw new Error('Compiled add-on ABI test currently requires macOS.');
  const executable = resolve('native/build/tests/addon');
  const compiler = Bun.spawn(
    [
      'c++',
      '-std=c++17',
      '-Wall',
      '-Wextra',
      '-Werror',
      '-I',
      resolve(sdk, 'src/api'),
      'native/tests/addon.cpp',
      '-o',
      executable,
    ],
    { stdout: 'inherit', stderr: 'inherit' },
  );
  if (await compiler.exited)
    throw new Error('SDK ABI test compilation failed.');
  const binary = resolve('native/build/mac', process.arch, addonName);
  for (const [scenario, env] of [
    ['full', full],
    ['empty', { BUCK_PROJECT: '', UNRELATED_SECRET: 'must-not-be-returned' }],
    ['oversize', { BUCK_PROJECT: 'x'.repeat(4097) }],
    ['api-failure', full],
  ] as const) {
    const child = Bun.spawn([executable, binary, scenario], {
      env,
      stdout: 'inherit',
      stderr: 'inherit',
    });
    if (await child.exited)
      throw new Error(`Compiled add-on ABI scenario failed: ${scenario}`);
  }
}
