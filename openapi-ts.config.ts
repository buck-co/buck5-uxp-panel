import { defaultPlugins, defineConfig } from '@hey-api/openapi-ts';

export default defineConfig({
  input: 'packages/buck5-uxp-client/schema/openapi.json',
  output: 'packages/buck5-uxp-client/src/generated',
  plugins: [
    ...defaultPlugins,
    { name: '@hey-api/client-fetch', throwOnError: true },
  ],
});
