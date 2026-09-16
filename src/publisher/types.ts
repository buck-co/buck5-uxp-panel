import type { WorkProject } from '../workfiles/types';
import type { SavedAssignment } from './assignments';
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
export interface EditContext {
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
  /** Independent timeline export preset for the MP4 preview. */
  previewPresetPath?: string;
  outputFolder: string;
  /** Canonical path returned by BUCK5's format template endpoint. */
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
    projectId: string,
    sequenceId: string,
  ): Promise<SavedAssignment | null>;
  saveAssignments?(
    projectId: string,
    values: { sequenceId: string; assignment: SavedAssignment }[],
  ): Promise<void>;
  renameSequence?(
    projectId: string,
    sequenceId: string,
    name: string,
  ): Promise<void>;
  inspect(): Promise<SourceProject | null>;
  extension(plan: HostExportPlan): Promise<string>;
  export(plan: HostExportPlan, path: string): Promise<boolean>;
}
export interface PickedFile {
  nativePath: string;
  name: string;
  isFile?: boolean;
  getMetadata(): Promise<{ size: number }>;
  read?(): Promise<unknown>;
}
export interface ExportFolder {
  nativePath: string;
  getEntries(): Promise<PickedFile[]>;
  createFolder?(name: string): Promise<ExportFolder>;
}
export interface PublisherFiles {
  projectFolder(project: string): Promise<ExportFolder>;
  pickPreset(): Promise<PickedFile | null>;
  listPresets(): Promise<PickedFile[]>;
  pickFolder(): Promise<ExportFolder | null>;
  resolveFolder(path: string): Promise<ExportFolder>;
}
