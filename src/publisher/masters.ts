import type { PickedFile, SourceProject } from './types.ts';

export const masterFiles = {
  hq: 'BUCK_Prores422HQ_Stereo.epr',
  rgb: 'BUCK_Prores4444.epr',
  alpha: 'BUCK_Prores4444-Alpha_Stereo.epr',
};
export type Master = keyof typeof masterFiles;
export const masterLabels = {
  hq: '422 HQ',
  rgb: '4444',
  alpha: '4444 + Alpha',
};

export function resolveMasters(
  ids: string[],
  batch: Master,
  overrides: Record<string, Master>,
  files: PickedFile[],
) {
  const result = new Map<string, PickedFile>();
  for (const id of ids) {
    const name = masterFiles[overrides[id] ?? batch];
    const matches = files.filter((file) => file.name === name);
    if (matches.length !== 1)
      throw new Error(
        matches.length
          ? `Duplicate preset: ${name}`
          : `Missing preset: ${name}`,
      );
    result.set(id, matches[0]);
  }
  return result;
}

export function assertSelection(
  expected: SourceProject,
  actual: SourceProject | null,
) {
  if (
    !actual ||
    expected.id !== actual.id ||
    expected.path !== actual.path ||
    actual.sequences.length !== expected.sequences.length ||
    expected.sequences.some((s) => {
      const current = actual.sequences.find((other) => other.id === s.id);
      return (
        !current ||
        (Object.keys(s) as (keyof typeof s)[]).some(
          (key) => current[key] !== s[key],
        )
      );
    })
  )
    throw new Error(
      'Premiere project, selection or timing changed. Refresh selected sequences.',
    );
}
