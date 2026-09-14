import { projectPath, type WorkfileHost, type WorkProject } from './types';

interface NativeProject {
  guid: { toString(): string };
  name: string;
  path: string;
  save(): Promise<boolean>;
  saveAs(path: string): Promise<boolean>;
}
interface OpenOptions {
  setShowConvertProjectDialog(value: boolean): OpenOptions;
  setShowLocateFileDialog(value: boolean): OpenOptions;
  setShowWarningDialog(value: boolean): OpenOptions;
}
declare const require: (name: 'premierepro') => {
  Project: {
    getActiveProject(): Promise<NativeProject | null>;
    open(path: string, options: OpenOptions): Promise<NativeProject>;
    createProject(path: string): Promise<NativeProject>;
  };
  OpenProjectOptions: new () => OpenOptions;
};
const info = (project: NativeProject): WorkProject => ({
  id: project.guid.toString(),
  name: project.name,
  path: project.path ? projectPath(project.path) : '',
});
async function bound(expected: WorkProject) {
  const project = await require('premierepro').Project.getActiveProject();
  if (
    !project ||
    project.guid.toString() !== expected.id ||
    (project.path ? projectPath(project.path) : '') !== expected.path
  )
    throw new Error(
      'The active Premiere project changed. Reopen the workfile dialog.',
    );
  return project;
}
export const workfileHost: WorkfileHost = {
  async current() {
    const project = await require('premierepro').Project.getActiveProject();
    return project ? info(project) : null;
  },
  async save(expected) {
    const project = await bound(expected);
    if (!expected.path)
      throw new Error(
        'Use Save workfile to choose a destination for this project.',
      );
    if (!(await project.save()))
      throw new Error(
        'Premiere did not save the project. Opening was cancelled.',
      );
  },
  async saveAs(expected, path) {
    const project = await bound(expected);
    if (!(await project.saveAs(projectPath(path))))
      throw new Error('Premiere cancelled or failed to save the project.');
    if (projectPath(project.path) !== projectPath(path))
      throw new Error('Premiere saved to an unexpected location.');
  },
  async open(path) {
    const api = require('premierepro');
    const options = new api.OpenProjectOptions()
      .setShowConvertProjectDialog(true)
      .setShowLocateFileDialog(true)
      .setShowWarningDialog(true);
    const project = await api.Project.open(projectPath(path), options);
    if (!project || projectPath(project.path) !== projectPath(path))
      throw new Error('Premiere did not open the requested project.');
  },
  async create(path, template) {
    if (template) {
      await this.open(template);
      const project = await this.current();
      if (!project) throw new Error('Template project did not open.');
      await this.saveAs(project, path);
    } else {
      const project = await require('premierepro').Project.createProject(
        projectPath(path),
      );
      if (!project || projectPath(project.path) !== projectPath(path))
        throw new Error('Premiere did not create the project.');
    }
  },
};
