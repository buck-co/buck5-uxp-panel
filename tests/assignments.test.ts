import { expect, test } from 'bun:test';
import { nameWithVersion, versionFromName } from '../src/publisher/assignments';

test('only explicit trailing version tokens are inferred', () => {
  for (const name of ['Edit_v004', 'Edit-v004', 'Edit V004'])
    expect(versionFromName(name)).toBe(4);
  for (const name of ['Edit02', 'Edit_2026', 'Edit_v004_final', 'Edit_v000'])
    expect(versionFromName(name)).toBeUndefined();
  expect(nameWithVersion('Edit_v004', 5)).toBe('Edit_v005');
  expect(nameWithVersion('Edit02', 5)).toBe('Edit02_v005');
});
