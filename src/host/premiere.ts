import type { HostAdapter, PremiereAPI } from './types';

declare const require: (id: 'premierepro') => PremiereAPI;
export const host: HostAdapter = {
  preview: false,
  async getProjectInfo() {
    const project = await require('premierepro').Project.getActiveProject();
    if (!project) return null;
    const sequence = await project.getActiveSequence();
    return { project: project.name, sequence: sequence?.name ?? null };
  },
};
