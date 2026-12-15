import type { WorkProject } from '../workfiles/types';
import type { SequenceEditMapping } from './assignments';
export interface SequenceInfo {
  id: string;
  name: string;
  endTicks: string;
  inTicks: string;
  outTicks: string;
  timebase: string;
  width: number;
  height: number;
}
export interface SourceProject extends WorkProject {
  sequences: SequenceInfo[];
  activeSequenceId: string | null;
}
export interface Entity {
  id: string;
  name: string;
  type: string;
}
export interface PublisherEdit extends Entity {
  type: 'Edit';
  editGroup: Entity;
  tasks: Entity[];
}
export interface EditContext {
  editGroup: Entity;
  project: Entity;
  edit: Entity;
  task: Entity;
}
export type ExportRange = 'full' | 'in-out';
export interface HostExportPlan {
  /** Explicit Aquarium selection captured when Publisher opens. */
  context?: EditContext;
  project: WorkProject;
  sequence: SequenceInfo;
  presetPath: string;
  outputFolder: string;
  /** Canonical render path resolved locally from the mounted project root. */
  outputPath?: string;
  /** Version selected while resolving outputPath. */
  outputVersion?: number;
  range: ExportRange;
}
export interface ExportPlan extends HostExportPlan {
  context: EditContext;
}
export interface PublisherHost {
  readAssignment?(
    premiereProjectId: string,
    sequenceId: string,
  ): Promise<SequenceEditMapping | null>;
  saveAssignments?(
    premiereProjectId: string,
    values: { sequenceId: string; assignment: SequenceEditMapping }[],
    isCurrent?: () => boolean,
  ): Promise<void>;
  renameSequence?(
    premiereProjectId: string,
    sequenceId: string,
    name: string,
  ): Promise<void>;
  inspect(options?: { selectedOnly?: boolean }): Promise<SourceProject | null>;
  extension(plan: HostExportPlan): Promise<string>;
  export(plan: HostExportPlan, path: string): Promise<boolean>;
}
export interface PickedFile {
  nativePath: string;
  name: string;
  isFile?: boolean;
  getMetadata(): Promise<{ size: number }>;
  read?(options?: { format: unknown }): Promise<unknown>;
  /** Optional UXP entry operation. Publish never removes existing media. */
  delete?(): Promise<unknown>;
}
export interface ExportFolder {
  prepare?(): Promise<void>;
  nativePath: string;
  getEntries(): Promise<PickedFile[]>;
  createFolder?(name: string): Promise<ExportFolder>;
}
export interface PublisherFiles {
  readMedia?: (path: string) => Promise<ArrayBuffer>;
  projectFolder(project: string): Promise<ExportFolder>;
  pickPreset(): Promise<PickedFile | null>;
  listPresets(): Promise<PickedFile[]>;
  pickFolder(): Promise<ExportFolder | null>;
  findFolder(path: string): Promise<ExportFolder | null>;
  resolveFolder(path: string): Promise<ExportFolder>;
  /** Opens a folder in Finder/Explorer (needs the launchProcess permission). */
  reveal?(path: string): Promise<void>;
  /** The plugin's private data folder, for the publish recovery record. */
  dataFolder?(): Promise<DataFolder>;
}
export interface DataFolder {
  getEntry(name: string): Promise<{ read(): Promise<string> }>;
  createFile(
    name: string,
    options: { overwrite: boolean },
  ): Promise<{ write(value: string): Promise<unknown> }>;
}
