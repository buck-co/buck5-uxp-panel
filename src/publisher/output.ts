import type { Client } from '@buck5/uxp-client';
import { canonicalPath } from '../paths';
import { contextApi } from './context';
import type { EditContext, ExportFolder, PublisherFiles } from './types';

export interface RenderOutput {
  /** Canonical path returned by BUCK5. */
  path: string;
  /** Native folder entry used to hand the destination to Premiere. */
  folder: ExportFolder;
  filename: string;
  version: number;
}

function segments(path: string) {
  return canonicalPath(path).split('/');
}

function parent(path: string) {
  const value = canonicalPath(path);
  const index = value.lastIndexOf('/');
  return index <= 0 ? '/' : value.slice(0, index);
}

function basename(path: string) {
  const value = canonicalPath(path);
  return value.slice(value.lastIndexOf('/') + 1);
}

function regexEscape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function versionFromEntry(name: string, wildcard: string) {
  const star = wildcard.indexOf('*');
  if (star < 0 || wildcard.indexOf('*', star + 1) >= 0) return null;
  const expression = new RegExp(
    `^${regexEscape(wildcard.slice(0, star))}(\\d+)${regexEscape(
      wildcard.slice(star + 1),
    )}$`,
  );
  const match = expression.exec(name);
  if (!match) return null;
  const value = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/**
 * Resolve the next available render path. BUCK5 formats a wildcard version;
 * UXP then inspects the stable parent folder and asks BUCK5 to format the
 * first unused numeric version. This keeps version selection server-template
 * aware while avoiding assumptions about padding or directory layout.
 */
export async function resolveRenderOutput(
  client: Client,
  files: PublisherFiles,
  context: EditContext,
  extension: string,
  requestedVersion?: number,
  publishedVersions: number[] = [],
  materialize = true,
): Promise<RenderOutput> {
  const wildcard = canonicalPath(
    await contextApi.formatRenderPath(client, context, extension, '*'),
  );
  const wildcardParts = segments(wildcard);
  const wildcardIndex = wildcardParts.findIndex((part) => part.includes('*'));
  let version = 1;
  const stableParent =
    wildcardIndex >= 0
      ? wildcardParts.slice(0, wildcardIndex).join('/') || '/'
      : wildcardParts.slice(0, -1).join('/') || '/';
  const folder = await files.resolveFolder(stableParent);
  const wildcardPart = wildcardIndex >= 0 ? wildcardParts[wildcardIndex] : '';
  const used = (await folder.getEntries())
    .map((entry) =>
      wildcardPart ? versionFromEntry(entry.name, wildcardPart) : null,
    )
    .filter((value): value is number => value !== null);
  const occupied = [...used, ...publishedVersions];
  if (occupied.length) version = Math.max(...occupied) + 1;
  if (requestedVersion !== undefined) {
    if (!Number.isSafeInteger(requestedVersion) || requestedVersion < 1)
      throw new Error('Choose a positive integer version.');
    if (occupied.includes(requestedVersion))
      throw new Error(
        `Version v${String(requestedVersion).padStart(3, '0')} already exists. Suggested: v${String(version).padStart(3, '0')}.`,
      );
    version = requestedVersion;
  }
  const path = canonicalPath(
    await contextApi.formatRenderPath(
      client,
      context,
      extension,
      String(version),
    ),
  );
  if (path.includes('*'))
    throw new Error(
      'BUCK5 did not resolve the render version in the output path.',
    );
  return {
    path,
    folder: materialize ? await files.resolveFolder(parent(path)) : folder,
    filename: basename(path),
    version,
  };
}
