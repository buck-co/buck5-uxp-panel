import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';
import { macFiles } from '../scripts/mac-files';
import { findIdentity, verifyArchive } from '../scripts/macos-release';

test('release signing requires an unambiguous Developer ID Application identity for the selected team', () => {
  const hash = 'A'.repeat(40);
  const valid = `  1) ${hash} "Developer ID Application: Example Studio (ABCDE12345)"`;
  const other = valid.replace('ABCDE12345', '0000000000');
  expect(findIdentity(valid)).toEqual({ hash, team: 'ABCDE12345' });
  expect(() =>
    findIdentity(valid.replace('Application', 'Installer')),
  ).toThrow();
  expect(() => findIdentity('0 valid identities found')).toThrow();
  expect(() => findIdentity(valid + '\n' + other)).toThrow();
  expect(() => findIdentity(other, 'ABCDE12345')).toThrow();
  expect(findIdentity(valid + '\n' + other, 'ABCDE12345').hash).toBe(hash);
});

test('artist CCX must contain only the approved plugin files with matching bytes', () => {
  const payload = Object.fromEntries(
    macFiles.map((name) => [name, new TextEncoder().encode(name)]),
  );
  const hashes = Object.fromEntries(
    macFiles.map((name) => [
      name,
      createHash('sha256').update(payload[name]).digest('hex'),
    ]),
  );
  verifyArchive(zipSync(payload), hashes);
  expect(() =>
    verifyArchive(
      zipSync({ ...payload, 'panel.js': payload['index.html'] }),
      hashes,
    ),
  ).toThrow('changed');
  expect(() =>
    verifyArchive(
      zipSync({ ...payload, 'panel.js.map': new Uint8Array() }),
      hashes,
    ),
  ).toThrow('Unexpected');
  delete payload['manifest.json'];
  expect(() => verifyArchive(zipSync(payload), hashes)).toThrow('Missing');
});
