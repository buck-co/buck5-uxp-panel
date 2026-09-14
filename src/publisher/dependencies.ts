import { canonicalPath, pathRelativeTo } from '../paths';
export interface TimelineReference {
  sequenceId: string;
  sequence: string;
  trackType: 'Video' | 'Audio';
  trackIndex: number;
  trackName: string;
  clipName: string;
}
export interface MediaDependency {
  name: string;
  path: string;
  kind: 'media' | 'proxy';
  offline: boolean;
  usedBy?: TimelineReference[];
}
export interface DependencyScan {
  files: MediaDependency[];
  issues: string[];
  sequences: number;
}
export const dependencyCoverage =
  'Selected timeline audio/video references, proxies and nested sequences only; unused project-bin media is excluded. Effects, LUTs, fonts, MOGRT internals, image-sequence members and filesystem symlinks are not fully audited.';

export const absolutePath = canonicalPath;
function references(file: MediaDependency) {
  if (!file.usedBy?.length) return '';
  return `\nTimeline references:\n${file.usedBy.map((use) => `${use.sequence} → ${use.trackType} ${use.trackIndex} (${use.trackName}) → ${use.clipName}`).join('\n')}`;
}
export function auditDependencies(scan: DependencyScan, root: string) {
  const canonicalRoot = canonicalPath(root);
  const issues = [...scan.issues];
  for (const file of scan.files) {
    if (file.offline)
      issues.push(
        `Offline ${file.kind}: ${file.name} — ${file.path}${references(file)}`,
      );
    try {
      const mapped = canonicalPath(file.path);
      if (!pathRelativeTo(mapped, canonicalRoot))
        issues.push(
          `Outside project folder (${file.kind}): ${file.name} — ${file.path}\nMapped media: ${mapped}${references(file)}`,
        );
    } catch {
      issues.push(
        `Unresolved ${file.kind}: ${file.name} — ${file.path || '(no path)'}${references(file)}`,
      );
    }
  }
  return { ...scan, root, canonicalRoot, issues: [...new Set(issues)] };
}

// These interfaces describe only the documented, read-only APIs used by this scan.
export interface DependencySequence {
  guid: { toString(): string };
  name: string;
  getVideoTrackCount(): Promise<number>;
  getAudioTrackCount(): Promise<number>;
  getVideoTrack(index: number): Promise<DependencyTrack>;
  getAudioTrack(index: number): Promise<DependencyTrack>;
}
interface DependencyTrack {
  name?: string;
  getTrackItems(
    type: number,
    includeEmpty: boolean,
  ): DependencyTrackItem[] | Promise<DependencyTrackItem[]>;
}
interface DependencyTrackItem {
  getProjectItem(): Promise<unknown>;
  getName?(): Promise<string>;
  isAdjustmentLayer?(): Promise<boolean>;
}
export interface DependencyClip {
  name: string;
  isSequence(): Promise<boolean>;
  getSequence(): Promise<DependencySequence>;
  isMergedClip(): Promise<boolean>;
  isMulticamClip(): Promise<boolean>;
  isOffline(): Promise<boolean>;
  getMediaFilePath(): Promise<string>;
  hasProxy(): Promise<boolean>;
  getProxyPath(): Promise<string>;
}
export async function scanSequenceDependencies(
  root: DependencySequence,
  cast: (item: unknown) => DependencyClip | null,
) {
  const result: DependencyScan = { files: [], issues: [], sequences: 0 };
  const visited = new Set<string>(),
    visiting = new Set<string>();
  let clips = 0;
  async function visit(sequence: DependencySequence, depth: number) {
    const id = sequence.guid.toString();
    if (visiting.has(id))
      throw new Error(`Cyclic nested sequence: ${sequence.name}`);
    if (visited.has(id)) return;
    if (depth > 64 || visited.size > 2000)
      throw new Error('Sequence nesting exceeds the inspection limit.');
    visiting.add(id);
    result.sequences++;
    for (const kind of ['Video', 'Audio'] as const) {
      const count = await sequence[`get${kind}TrackCount`]();
      for (let index = 0; index < count; index++) {
        const track = await sequence[`get${kind}Track`](index);
        // TrackItemType.Clip is documented as 1; include muted/disabled clips conservatively.
        for (const item of await track.getTrackItems(1, false)) {
          if (++clips > 100000)
            throw new Error('Timeline exceeds the inspection limit.');
          try {
            // Adjustment layers are generated, not external media. Their effect
            // assets remain explicitly outside this media-path audit's coverage.
            if (item.isAdjustmentLayer && (await item.isAdjustmentLayer()))
              continue;
            const clip = cast(await item.getProjectItem());
            if (!clip) throw new Error('Cannot inspect project item.');
            if ((await clip.isMulticamClip()) || (await clip.isMergedClip())) {
              result.issues.push(
                `Unsupported multicam/merged source: ${clip.name}`,
              );
              continue;
            }
            if (await clip.isSequence()) {
              await visit(await clip.getSequence(), depth + 1);
              continue;
            }
            const usedBy: TimelineReference[] = [
              {
                sequenceId: id,
                sequence: sequence.name,
                trackType: kind,
                trackIndex: index + 1,
                trackName: track.name ?? `${kind} ${index + 1}`,
                clipName: item.getName ? await item.getName() : clip.name,
              },
            ];
            result.files.push({
              name: clip.name,
              path: await clip.getMediaFilePath(),
              kind: 'media',
              offline: await clip.isOffline(),
              usedBy,
            });
            if (await clip.hasProxy())
              result.files.push({
                name: clip.name,
                path: await clip.getProxyPath(),
                kind: 'proxy',
                offline: false,
                usedBy,
              });
          } catch (error) {
            result.issues.push(
              `${sequence.name}, ${kind} track ${index + 1}: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      }
    }
    visiting.delete(id);
    visited.add(id);
  }
  await visit(root, 0);
  const files = new Map<string, MediaDependency>();
  for (const file of result.files) {
    const key = `${file.kind}:${file.path}:${file.offline}`;
    const previous = files.get(key);
    const uses = [...(previous?.usedBy ?? []), ...(file.usedBy ?? [])];
    files.set(key, {
      ...file,
      usedBy: [
        ...new Map(uses.map((use) => [JSON.stringify(use), use])).values(),
      ],
    });
  }
  result.files = [...files.values()];
  return result;
}
