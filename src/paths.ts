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
