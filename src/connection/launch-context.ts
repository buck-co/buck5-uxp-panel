import { type Endpoints, validateEndpoints } from './endpoints';

export interface LaunchContext {
  endpoints?: Endpoints;
  softwareId?: string;
  projectId?: string;
  projectName?: string;
}

export interface StartupSettings {
  endpoints: Endpoints | null;
  context: LaunchContext | null;
  source: 'environment' | 'saved' | 'manual';
  warning?: string;
}

// The native interface returns only the allowlisted BUCK5 launch values.
export function parseLaunchContext(input: unknown): LaunchContext | null {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('The BUCK5 native add-on returned invalid launch data.');
  const values = input as Record<string, unknown>;
  function value(key: string): string | undefined {
    const raw = values[key];
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (
      typeof raw !== 'string' ||
      raw.length > 4096 ||
      Array.from(raw).some((character) => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127;
      })
    )
      throw new Error(`Invalid launch variable ${key}.`);
    return raw.trim() || undefined;
  }
  const apiUrl = value('BUCK5_DAEMON_HOST');
  const bridgeUrl = value('BUCK5_BRIDGE_URL');
  const softwareId = value('BUCK_SOFTWARE_ID');
  const originalProjectId = value('BUCK_PROJECT_ID');
  const aliasProjectId = value('BUCK5_PROJECT_ID');
  if (
    originalProjectId &&
    aliasProjectId &&
    originalProjectId !== aliasProjectId
  )
    throw new Error(
      'BUCK_PROJECT_ID and BUCK5_PROJECT_ID refer to different productions.',
    );
  const projectId = originalProjectId ?? aliasProjectId;
  const projectName = value('BUCK_PROJECT');
  if (!apiUrl && !bridgeUrl && !softwareId && !projectId && !projectName)
    return null;
  if (!!apiUrl !== !!bridgeUrl)
    throw new Error(
      'Premiere inherited an incomplete BUCK5 connection. Both BUCK5_DAEMON_HOST and BUCK5_BRIDGE_URL are required.',
    );
  return {
    endpoints:
      apiUrl && bridgeUrl
        ? validateEndpoints({ apiUrl, bridgeUrl })
        : undefined,
    softwareId,
    projectId,
    projectName,
  };
}

export async function resolveStartup(
  readEnvironment: () => unknown | Promise<unknown>,
  readSaved: () => Promise<Endpoints | null>,
): Promise<StartupSettings> {
  let context: LaunchContext | null = null;
  const warnings: string[] = [];
  try {
    context = parseLaunchContext(await readEnvironment());
  } catch (error) {
    warnings.push(error instanceof Error ? error.message : String(error));
  }
  if (context?.endpoints)
    return { endpoints: context.endpoints, context, source: 'environment' };
  let endpoints: Endpoints | null = null;
  try {
    endpoints = await readSaved();
  } catch {
    warnings.push(
      'Saved connection could not be read. Enter the Desktop addresses again.',
    );
  }
  return {
    endpoints,
    context,
    source: endpoints ? 'saved' : 'manual',
    warning: warnings.length ? warnings.join(' ') : undefined,
  };
}
