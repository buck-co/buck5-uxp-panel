import { errorMessage } from '../connection/errors';
import { canonicalPath } from '../paths';
import { previewPresetName } from './aquarium';
import {
  resolveMappingContext,
  restoreSequenceMapping,
  type SequenceAssignment,
  type SequenceEditMapping,
  versionFromName,
} from './assignments';
import { type RenderOutput, resolveRenderOutput } from './output';
import type {
  EditContext,
  Entity,
  ExportFolder,
  ExportRange,
  HostExportPlan,
  PickedFile,
  PublisherEdit,
  PublisherFiles,
  SequenceInfo,
  SourceProject,
} from './types';

/** The preset preselected when the shared presets folder is available. */
export function defaultPreset(presets: PickedFile[]) {
  return (
    presets.find(
      (item) =>
        item.name.replace(/\.epr$/i, '').toLowerCase() === 'buck_prores422hq',
    ) ?? null
  );
}

/** The fixed MP4 preview preset; required for every publish. */
export async function findPreviewPreset(files: PublisherFiles) {
  const matches = (await files.listPresets()).filter(
    (item) => item.name === previewPresetName,
  );
  if (matches.length !== 1 || (await matches[0].getMetadata()).size <= 0)
    throw new Error(
      `A readable ${previewPresetName} is required in the shared AME presets folder.`,
    );
  return matches[0].nativePath;
}

/**
 * Assignment rows after a refresh. Choices made this session win (including
 * unsaved ones); otherwise the mapping stored on the sequence is restored.
 */
export async function buildSequenceRows(
  sequences: SequenceInfo[],
  edits: PublisherEdit[],
  previous: Record<string, SequenceAssignment>,
  readStored?: (sequenceId: string) => Promise<SequenceEditMapping | null>,
) {
  const rows: Record<string, SequenceAssignment> = {};
  const warnings: string[] = [];
  for (const sequence of sequences) {
    const before = previous[sequence.id];
    let stored: SequenceEditMapping = {
      editId: before?.editId || null,
      taskId: before?.taskId || null,
    };
    if (!before && readStored) {
      try {
        stored = (await readStored(sequence.id)) ?? stored;
      } catch (error) {
        console.warn(
          '[BUCK5 Publisher] Metadata read unavailable',
          sequence.id,
          errorMessage(error),
        );
        warnings.push(`${sequence.name}: ${errorMessage(error)}`);
      }
    }
    const restored = restoreSequenceMapping(edits, stored);
    rows[sequence.id] = {
      sequenceId: sequence.id,
      editId: restored.editId ?? '',
      taskId: restored.taskId ?? '',
      version: before?.version ?? String(versionFromName(sequence.name) ?? ''),
    };
  }
  return { rows, warnings };
}

export interface Destination {
  context: EditContext;
  output: RenderOutput;
}

/**
 * Resolve each selected sequence's Edit/Task context and render destination.
 * Reports a per-row result as it goes; throws on the first failing sequence.
 */
export async function resolveDestinations(input: {
  production: Entity;
  edits: PublisherEdit[];
  rows: Record<string, SequenceAssignment>;
  ids: string[];
  sequenceName: (id: string) => string;
  versions: (taskId: string) => Promise<number[]>;
  files: PublisherFiles;
  /** Grant folder access for the resolved destinations (publish time only). */
  materialize?: boolean;
  onResult?: (id: string, text: string) => void;
}) {
  const versionsByTask = new Map<string, number[]>();
  const destinations = new Map<string, Destination>();
  const paths = new Set<string>();
  for (const id of input.ids) {
    const row = input.rows[id];
    let stage = 'Validate sequence mapping';
    try {
      const context = resolveMappingContext(input.production, input.edits, {
        editId: row?.editId,
        taskId: row?.taskId,
      });
      const value = row.version.trim();
      if (value && (!/^\d+$/.test(value) || Number(value) < 1))
        throw new Error(
          'Version must be a positive integer or blank for Auto.',
        );
      let versions = versionsByTask.get(context.task.id);
      if (!versions) {
        stage = 'Check Aquarium versions';
        versions = await input.versions(context.task.id);
        versionsByTask.set(context.task.id, versions);
      }
      stage = 'Resolve render destination';
      const output = await resolveRenderOutput(
        input.files,
        context,
        'mov',
        value ? Number(value) : undefined,
        versions,
        false,
      );
      const path = canonicalPath(output.path);
      if (paths.has(path))
        throw new Error(
          'Another selected sequence targets this same file. Choose a different Edit, Task or version.',
        );
      paths.add(path);
      destinations.set(id, { context, output });
      input.onResult?.(
        id,
        `v${String(output.version).padStart(3, '0')} — ${output.path}`,
      );
    } catch (error) {
      const message = `${stage}: ${errorMessage(error)}`;
      console.error(
        '[BUCK5 Publisher] Destination check failed',
        JSON.stringify(
          {
            sequenceId: id,
            sequenceName: input.sequenceName(id),
            projectKey: input.production.id,
            editKey: row?.editId,
            taskKey: row?.taskId,
            stage,
            error: errorMessage(error),
          },
          null,
          2,
        ),
      );
      input.onResult?.(id, message);
      throw new Error(`${input.sequenceName(id)}: ${message}`);
    }
  }
  if (input.materialize)
    for (const item of destinations.values())
      item.output.folder = await input.files.resolveFolder(
        item.output.path.slice(0, item.output.path.lastIndexOf('/')),
      );
  return destinations;
}

/** One export plan per selected sequence, plus the folder each one writes to. */
export function buildPlans(input: {
  project: SourceProject;
  ids: string[];
  destinations: Map<string, Destination>;
  preset: PickedFile;
  previewPresetPath: string;
  /** Used when a destination has no granted folder of its own. */
  fallbackFolder: ExportFolder;
  range: ExportRange;
}) {
  const folders = new Map<string, ExportFolder>();
  const plans: HostExportPlan[] = input.ids.map((id) => {
    const sequence = input.project.sequences.find((item) => item.id === id);
    if (!sequence)
      throw new Error('A selected sequence is missing. Refresh Publisher.');
    const destination = input.destinations.get(id);
    if (!destination) throw new Error('Missing sequence assignment.');
    const folder = destination.output.folder ?? input.fallbackFolder;
    folders.set(id, folder);
    return {
      project: {
        id: input.project.id,
        name: input.project.name,
        path: input.project.path,
      },
      sequence: { ...sequence },
      context: destination.context,
      previewPresetPath: input.previewPresetPath,
      presetPath: input.preset.nativePath,
      outputFolder: folder.nativePath,
      outputPath: destination.output.path,
      outputVersion: destination.output.version,
      range: input.range,
    };
  });
  return { plans, folders };
}
