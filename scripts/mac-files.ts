import { addonName } from '../src/connection/native-addon';
import { masterFiles } from '../src/publisher/masters';

export const macAddons = ['arm64', 'x64'].map(
  (arch) => `mac/${arch}/${addonName}`,
);
export const macFiles = [
  'index.html',
  'manifest.json',
  'panel.js',
  'panel.css',
  ...Object.values(masterFiles).map((name) => `presets/${name}`),
  ...macAddons,
];
