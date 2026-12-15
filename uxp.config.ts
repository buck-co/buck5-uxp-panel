// Plugin identity and host requirements live here; version comes from package.json.
export default {
  id: 'com.buck5.premiere.beta',
  name: 'BUCK5 Beta',
  host: { app: 'premierepro', minVersion: '26.2.0' },
  panel: {
    id: 'main',
    label: { default: 'BUCK5 Beta' },
    minimumSize: { width: 336, height: 396 },
    preferredDockedSize: { width: 336, height: 604 },
    preferredFloatingSize: { width: 336, height: 604 },
  },
  requiredPermissions: {
    network: {
      domains: [
        'http://localhost',
        'ws://localhost',
        'https://localhost',
        'wss://localhost',
      ],
    },
    localFileSystem: 'request',
    // Publisher "Open render folder": shell.openPath on folders only ("").
    launchProcess: { schemes: [], extensions: [''] },
  },
};
