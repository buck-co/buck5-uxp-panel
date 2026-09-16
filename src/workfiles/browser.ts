import type { WorkfileAccess, WorkfileHost } from './types';

const unavailable = async (): Promise<never> => {
  throw new Error('Workfile operations require the native Premiere panel.');
};
export const workfileHost: WorkfileHost = {
  current: async () => null,
  save: unavailable,
  saveAs: unavailable,
  open: unavailable,
  create: unavailable,
};
export const workfileAccess: WorkfileAccess = {
  prepare: unavailable,
  readable: unavailable,
  verify: unavailable,
};
export const allowWorkFolder = unavailable;
export const allowWorkFolderAt = unavailable;
export const loadWorkFolder = async () => null;
