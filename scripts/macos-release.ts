import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { unzipSync, type Zippable, zipSync } from 'fflate';
import { name as profile, version } from '../package.json';
import config from '../uxp.config';
import { macAddons, macFiles } from './mac-files';
import { outputs } from './outputs';
import { validateBuild } from './validate';

const base = `${config.id}-${version}-macos`;
const root = resolve('dist/signing', base);
const sha = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
const run = (file: string, ...args: string[]) =>
  execFileSync(file, args, { encoding: 'utf8' }).trim();

export function findIdentity(list: string, team?: string) {
  const matches = [
    ...list.matchAll(
      /\b([\da-fA-F]{40}) "Developer ID Application: [^"\n]+ \(([A-Z0-9]{10})\)"/g,
    ),
  ].filter((match) => !team || match[2] === team);
  if (matches.length !== 1)
    throw new Error(
      'Expected one valid Developer ID Application identity. Check Keychain and set BUCK5_TEAM_ID to select the studio team.',
    );
  return { hash: matches[0][1], team: matches[0][2] };
}

function preflight(testOnly = false) {
  if (process.platform !== 'darwin') throw new Error('Run on the signing Mac.');
  run('/usr/bin/xcrun', '--find', 'notarytool');
  const identity = findIdentity(
    run('/usr/bin/security', 'find-identity', '-v', '-p', 'codesigning'),
    process.env.BUCK5_TEAM_ID,
  );
  const pem = run(
    '/usr/bin/security',
    'find-certificate',
    '-a',
    '-c',
    'Developer ID Application',
    '-p',
  );
  const cert = pem
    .match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)
    ?.map((block) => new X509Certificate(block))
    .find(
      (item) =>
        item.fingerprint.replace(/:/g, '') === identity.hash.toUpperCase(),
    );
  if (!cert || !(Date.parse(cert.validTo) > Date.now()))
    throw new Error('Developer ID certificate missing or expired.');
  if (Date.parse(cert.validTo) - Date.parse(cert.validFrom) < 365 * 86400000) {
    const message =
      'This certificate has a validity period under Adobe’s one-year minimum.';
    if (!testOnly) throw new Error(message);
    console.warn(message, 'Internal signing test only. Do not distribute.');
  }
  console.log(
    'Found Developer ID Application for team',
    identity.team,
    'expires',
    cert.validTo,
  );
  return identity;
}

function verifySignature(path: string, team: string) {
  if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error('Invalid Apple team ID.');
  run(
    '/usr/bin/codesign',
    '--verify',
    '--strict',
    '-R',
    `=anchor apple generic and certificate leaf[subject.OU] = "${team}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`,
    path,
  );
}

export function verifyArchive(
  bytes: Uint8Array,
  hashes: Record<string, string>,
) {
  const seen = new Set<string>();
  const data = unzipSync(bytes, {
    filter(file) {
      if (
        file.name.endsWith('/') &&
        macFiles.some((name) => name.startsWith(file.name))
      )
        return false;
      if (!macFiles.includes(file.name) || seen.has(file.name))
        throw new Error('Unexpected or duplicate CCX entry: ' + file.name);
      seen.add(file.name);
      return true;
    },
  });
  for (const name of macFiles)
    if (!data[name] || sha(data[name]) !== hashes[name])
      throw new Error('Missing or changed CCX file: ' + name);
}

async function notarize(testOnly: boolean) {
  const { hash, team } = preflight(testOnly);
  if (!process.env.BUCK5_TEAM_ID)
    throw new Error(
      'Confirm the studio team by setting BUCK5_TEAM_ID before signing.',
    );
  // Use a fresh directory on every attempt. Never modify the development binaries.
  await mkdir(root, { recursive: true });
  const attempt = await mkdtemp(join(root, 'attempt-'));
  const plugin = join(attempt, 'plugin');
  const hashes: Record<string, string> = {};
  const helpers: Zippable = {};
  const files = unzipSync(await readFile(join(outputs.release, base + '.ccx')));
  for (const name of macFiles) {
    const path = join(plugin, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, files[name], {
      mode: macAddons.includes(name) ? 0o755 : 0o644,
    });
  }
  await validateBuild(plugin);
  for (const name of macAddons) {
    const path = join(plugin, name);
    run(
      '/usr/bin/codesign',
      '--force',
      '--sign',
      hash,
      '--timestamp',
      '--options',
      'runtime',
      path,
    );
    verifySignature(path, team);
    helpers[name] = [await readFile(path), { os: 3, attrs: 0o100755 << 16 }];
  }
  for (const name of macFiles)
    hashes[name] = sha(await readFile(join(plugin, name)));
  const upload = join(attempt, 'helpers.zip');
  await writeFile(upload, zipSync(helpers));
  console.log(
    'Submitting both signed native helpers to Apple for notarization.',
    attempt,
  );
  await writeFile(
    join(attempt, 'submission.json'),
    JSON.stringify(
      { team, hashes, testOnly, uploadHash: sha(await readFile(upload)) },
      null,
      2,
    ),
  );
  await submit(attempt);
}

async function submit(attempt: string) {
  const { team, hashes, testOnly, uploadHash } = JSON.parse(
    await readFile(join(attempt, 'submission.json'), 'utf8'),
  );
  const upload = join(attempt, 'helpers.zip');
  if (
    team !== process.env.BUCK5_TEAM_ID ||
    !team ||
    sha(await readFile(upload)) !== uploadHash
  )
    throw new Error('Check the signing team and helper archive.');
  const result = JSON.parse(
    run(
      '/usr/bin/xcrun',
      'notarytool',
      'submit',
      upload,
      '--keychain-profile',
      profile,
      '--wait',
      '--output-format',
      'json',
    ),
  );
  if (result.status !== 'Accepted' || !result.id)
    throw new Error(
      'Apple did not accept this submission. Check notarytool log for ' +
        result.id,
    );
  await writeFile(
    join(attempt, 'receipt.json'),
    JSON.stringify({ id: result.id, team, hashes, testOnly }, null, 2),
  );
  console.log(
    'Apple accepted the helpers. Package this manifest in UDT:',
    join(attempt, 'plugin', 'manifest.json'),
  );
  console.log(
    'After packaging, run bun run release:verify "' +
      attempt +
      '" "/path/to/package.ccx"',
  );
}

async function verify(attempt: string, file: string) {
  if (!attempt || !file?.endsWith('.ccx'))
    throw new Error(
      'Pass the accepted attempt folder and the CCX produced by UDT.',
    );
  const { id, team, hashes, testOnly } = JSON.parse(
    await readFile(join(attempt, 'receipt.json'), 'utf8'),
  );
  if (!id || !team || team !== process.env.BUCK5_TEAM_ID)
    throw new Error('Check the Apple receipt and BUCK5_TEAM_ID.');
  const bytes = await readFile(file);
  verifyArchive(bytes, hashes);
  const plugin = join(attempt, 'plugin');
  for (const name of macFiles)
    if (sha(await readFile(join(plugin, name))) !== hashes[name])
      throw new Error('Staging changed. Start a new signing attempt.');
  await validateBuild(plugin);
  for (const name of macAddons) verifySignature(join(plugin, name), team);
  if (testOnly) {
    console.log(
      'Internal signing test verified. Ineligible for artist distribution.',
    );
    return;
  }
  const out = resolve('dist/artist', base);
  await mkdir(dirname(out), { recursive: true });
  await mkdir(out);
  await writeFile(join(out, base + '.ccx'), bytes);
  await writeFile(join(out, 'SHA256.txt'), sha(bytes) + '  ' + base + '.ccx\n');
  await writeFile(
    join(out, 'INSTALL.txt'),
    await readFile('docs/ARTIST_INSTALL.txt'),
  );
  console.log('Ready for a clean-Mac install test:', out);
}

if (import.meta.main) {
  const [command, attempt, file] = Bun.argv.slice(2);
  if (command === 'check') preflight();
  else if (command === 'notarize' || command === 'test-sign')
    await notarize(command === 'test-sign');
  else if (command === 'resume') await submit(attempt);
  else if (command === 'verify') await verify(attempt, file);
  else throw new Error('Expected check, notarize or verify.');
}
