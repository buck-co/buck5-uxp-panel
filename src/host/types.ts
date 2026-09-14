export interface ProjectInfo {
  project: string;
  sequence: string | null;
}
export interface HostAdapter {
  readonly preview: boolean;
  getProjectInfo(): Promise<ProjectInfo | null>;
}
// Deliberately narrow API surface; extend it using Adobe's host reference.
export interface PremiereAPI {
  Project: {
    getActiveProject(): Promise<{
      name: string;
      getActiveSequence(): Promise<{ name: string } | null>;
    } | null>;
  };
}
