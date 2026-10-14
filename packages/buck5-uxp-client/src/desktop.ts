import type { Config } from './generated/client';
import { createClient } from './generated/client';
import { client } from './generated/client.gen';

/** Desktop supplies its dynamic API address at launch, just as in @buck5/client.
 * Snapshot package configuration per connection so reconnects cannot retarget
 * another connection's in-flight requests. */
export function createDesktopClient(apiUrl?: string, overrides: Config = {}) {
  const config = client.getConfig();
  const baseUrl = apiUrl || config.baseUrl;
  if (!baseUrl)
    throw new Error(
      'BUCK5 Desktop has not supplied an API address. Launch Premiere from BUCK5.',
    );
  return createClient({ ...config, ...overrides, baseUrl });
}
