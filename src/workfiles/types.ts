import { canonicalPath } from '../paths';
export interface WorkProject {
  id: string;
  path: string;
  name: string;
}
export interface WorkfileHost {
  current(): Promise<WorkProject | null>;
  save(project: WorkProject): Promise<void>;
  saveAs(project: WorkProject, path: string): Promise<void>;
  open(path: string): Promise<void>;
  create(path: string, template?: string): Promise<void>;
}
export interface WorkfileAccess {
  prepare(path: string, overwrite: boolean): Promise<void>;
  readable(path: string): Promise<void>;
  verify(path: string): Promise<void>;
}
export interface PipelineProject {
  id: string;
  name: string;
}
export type WorkfileTool = 'OpenDialog' | 'SaveDialog';
export function projectPath(path: unknown): string {
  if (
    typeof path !== 'string' ||
    !path ||
    Array.from(path).some((character) => character.charCodeAt(0) < 32)
  )
    throw new Error('Missing or invalid project path.');
  const normalized = canonicalPath(path);
  if (!/\.prproj$/i.test(normalized))
    throw new Error('Only Premiere .prproj workfiles are supported.');
  return normalized;
}
