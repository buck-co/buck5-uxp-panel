import type { WorkProject } from '../workfiles/types';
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
export interface ShotContext {
  project: Entity;
  sequence: Entity;
  shot: Entity;
  task: Entity;
}
export type ExportRange = 'full' | 'in-out';
export interface HostExportPlan {
  project: WorkProject;
  sequence: SequenceInfo;
  presetPath: string;
  outputFolder: string;
  range: ExportRange;
}
export interface ExportPlan extends HostExportPlan {
  context: ShotContext;
}
export interface PublisherHost {
  inspect(): Promise<SourceProject | null>;
  extension(plan: HostExportPlan): Promise<string>;
  export(plan: HostExportPlan, path: string): Promise<boolean>;
}
export interface PickedFile {
  nativePath: string;
  name: string;
  getMetadata(): Promise<{ size: number }>;
  read?(): Promise<unknown>;
}
export interface ExportFolder {
  nativePath: string;
  getEntries(): Promise<PickedFile[]>;
}
export interface PublisherFiles {
  pickPreset(): Promise<PickedFile | null>;
  pickFolder(): Promise<ExportFolder | null>;
}
