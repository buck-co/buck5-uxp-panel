import { canonicalPath } from '../paths';
import type { EditContext } from './types';

export const PREMIERE_APP_TOKEN = 'ppro';

export function renderToken(value: string): string {
  const token = Array.from(value.trim())
    .map((char) =>
      char.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(char) ? '_' : char,
    )
    .join('')
    .replace(/[. ]+$/, '');
  if (!token || token === '.' || token === '..')
    throw new Error('Invalid render path token.');
  return token;
}

export function renderPathSuffix(
  context: EditContext,
  extension: string,
  version: string,
) {
  if (!context.editGroup?.id)
    throw new Error('Select an Edit with a valid Edit Group.');
  const ext = extension.replace(/^\./, '').toLowerCase();
  if (!/^[a-z0-9]+$/.test(ext)) throw new Error('Invalid render extension.');
  if (
    version !== '*' &&
    (!/^\d+$/.test(version) ||
      !Number.isSafeInteger(Number(version)) ||
      Number(version) < 1)
  )
    throw new Error('Invalid render version.');
  const edit = renderToken(context.edit.name),
    task = renderToken(context.task.name);
  const stem = `${edit}_${task}_v${version === '*' ? '*' : String(Number(version)).padStart(3, '0')}`;
  return `/Production/edits/${renderToken(context.editGroup.name)}/${edit}/${task}/${PREMIERE_APP_TOKEN}/render/${stem}/${stem}.${ext}`;
}

/** Temporary local destination contract until Edit templates are available. */
export function formatEditRenderPath(
  projectRoot: string,
  context: EditContext,
  extension: string,
  version: string,
) {
  const root = canonicalPath(projectRoot);
  if (root === '/' || /^[A-Za-z]:\/$/.test(root) || root.includes('*'))
    throw new Error('Invalid project root for render destination.');
  return root + renderPathSuffix(context, extension, version);
}
