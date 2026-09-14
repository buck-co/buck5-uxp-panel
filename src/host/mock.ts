import type { HostAdapter } from './types';
export const host: HostAdapter = {
  preview: true,
  async getProjectInfo() {
    return { project: 'Brand film.prproj', sequence: 'Main edit' };
  },
};
