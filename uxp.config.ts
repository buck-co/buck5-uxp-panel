// Plugin identity and host requirements live here; version comes from package.json.
export default {
  id: 'com.example.solid-premiere',
  name: 'BUCK5',
  host: { app: 'premierepro', minVersion: '25.6.0' },
  panel: {
    id: 'main',
    label: { default: 'BUCK5' },
    minimumSize: { width: 260, height: 260 },
    preferredDockedSize: { width: 320, height: 420 },
    preferredFloatingSize: { width: 360, height: 480 },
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
  },
};
