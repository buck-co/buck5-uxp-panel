import type { RehearsalHost } from './rehearsal';
import type { PublisherFiles, PublisherHost } from './types';

const unavailable = async (): Promise<never> => {
  throw new Error(
    'Use the native Premiere panel for Publisher inspection and export.',
  );
};
export const publisherHost: PublisherHost = {
  inspect: async () => null,
  extension: unavailable,
  export: unavailable,
};
export const publisherFiles: PublisherFiles = {
  projectFolder: unavailable,
  pickPreset: unavailable,
  listPresets: unavailable,
  pickFolder: unavailable,
  resolveFolder: unavailable,
};

export const rehearsalHost: RehearsalHost = {
  ...publisherHost,
  capabilities: unavailable,
  dependencies: unavailable,
  save: unavailable,
  otio: unavailable,
  queue: unavailable,
};
