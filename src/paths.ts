/** Confirmed namespace aliases. Match whole directory prefixes, never substrings. */
export const pathMappings = [
  { from: '/System/Volumes/Data/buck', to: '/buck' },
] as const;

/** Shared logical identity for comparison/API paths; native UXP entries retain their grants. */
export function canonicalPath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value ||
    [...value].some((character) => character.charCodeAt(0) < 32)
  )
    throw new Error('Invalid absolute path.');
  const slashes = value.replace(/\\/g, '/');
  if (
    !/^(\/|[A-Za-z]:\/)/.test(slashes) ||
    slashes.split('/').some((part) => part === '.' || part === '..')
  )
    throw new Error('An absolute path without traversal is required.');
  // Preserve a UNC prefix. Internal repeated separators have no directory identity.
  let path =
    (slashes.startsWith('//') ? '//' : '') +
    (slashes.startsWith('//') ? slashes.slice(2) : slashes).replace(
      /\/{2,}/g,
      '/',
    );
  if (path !== '/' && !/^[A-Za-z]:\/$/.test(path))
    path = path.replace(/\/+$/, '');
  for (const mapping of pathMappings)
    if (path === mapping.from || path.startsWith(`${mapping.from}/`))
      return mapping.to + path.slice(mapping.from.length);
  return path;
}

export function samePath(left: string, right: string) {
  return canonicalPath(left) === canonicalPath(right);
}

/** A relative suffix within root, empty for root itself, or null for an outside path. */
export function pathRelativeTo(value: string, root: string): string | null {
  const path = canonicalPath(value),
    base = canonicalPath(root);
  if (path === base) return '';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

/** Build the BUCK project root from the launch project name on every supported OS. */
export function buckProjectFolder(
  project: unknown,
  platform: 'darwin' | 'win32' | 'linux' = 'darwin',
): string {
  if (
    typeof project !== 'string' ||
    !project.trim() ||
    project !== project.trim() ||
    project === '.' ||
    project === '..' ||
    Array.from(project).some((character) => {
      const code = character.charCodeAt(0);
      return character === '/' || character === '\\' || code < 32;
    }) ||
    project.length > 128
  )
    throw new Error('BUCK project name is not a valid folder name.');
  const name = project.trim();
  return platform === 'win32'
    ? `\\\\buck\\work\\current\\${name}`
    : `/buck/work/current/${name}`;
}

/** Shared BUCK Adobe Media Encoder presets folder for the current platform. */
export function buckSharedPresetFolder(
  platform: 'darwin' | 'win32' | 'linux' = 'darwin',
): string {
  return platform === 'win32'
    ? '\\\\buck\\globalprefs\\SHARED\\AME\\presets'
    : '/buck/globalprefs/SHARED/AME/presets';
}
