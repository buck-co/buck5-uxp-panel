import type { PublishHost } from './publisher';
import type { PublisherFiles, PublisherHost } from './types';

const unavailable = async (): Promise<never> => {
  throw new Error(
    'Use the native Premiere panel for Publisher inspection and export.',
  );
};
export const publisherHost: PublisherHost = {
  readAssignment: unavailable,
  saveAssignments: unavailable,
  inspect: async () => null,
  extension: unavailable,
  export: unavailable,
};
export const publisherFiles: PublisherFiles = {
  projectFolder: unavailable,
  pickPreset: unavailable,
  listPresets: unavailable,
  pickFolder: unavailable,
  findFolder: unavailable,
  resolveFolder: unavailable,
};

export const rehearsalHost: PublishHost = {
  ...publisherHost,
  capabilities: unavailable,
  dependencies: unavailable,
  save: unavailable,
  otio: unavailable,
  queue: unavailable,
};

export const reviewEncoder = unavailable;
