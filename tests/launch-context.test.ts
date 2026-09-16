import { describe, expect, test } from 'bun:test';
import {
  parseLaunchContext,
  resolveStartup,
} from '../src/connection/launch-context';

const environment = {
  BUCK5_DAEMON_HOST: 'http://localhost:49356',
  BUCK5_BRIDGE_URL: 'ws://localhost:49341',
  BUCK_SOFTWARE_ID: '493374941',
  BUCK_PROJECT: 'POST_SANDBOX',
  BUCK_PROJECT_ID: '493268704',
};
const saved = {
  apiUrl: 'http://localhost:61634',
  bridgeUrl: 'ws://localhost:61628',
};

describe('Premiere launch context', () => {
  test('accepts the BUCK5_PROJECT_ID alias and rejects conflicting project IDs', () => {
    expect(
      parseLaunchContext({
        BUCK_PROJECT: 'Production',
        BUCK5_PROJECT_ID: '42',
      }),
    ).toMatchObject({ projectName: 'Production', projectId: '42' });
    expect(() =>
      parseLaunchContext({ BUCK_PROJECT_ID: '41', BUCK5_PROJECT_ID: '42' }),
    ).toThrow('different productions');
  });
  test('uses inherited endpoints before stale or corrupt saved settings and preserves IDs', async () => {
    const result = await resolveStartup(
      () => environment,
      async () => {
        throw new Error('Must not read saved settings');
      },
    );
    expect(result.source).toBe('environment');
    expect(result.endpoints?.apiUrl).toBe(environment.BUCK5_DAEMON_HOST);
    expect(result.context?.softwareId).toBe('493374941');
    expect(result.context?.projectId).toBe('493268704');
    expect(result.context?.projectName).toBe('POST_SANDBOX');
    expect(result.warning).toBeUndefined();
  });
  test('supports launching outside BUCK5 and browser preview', async () => {
    expect(parseLaunchContext({})).toBeNull();
    expect(
      (
        await resolveStartup(
          () => ({}),
          async () => saved,
        )
      ).source,
    ).toBe('saved');
    expect(
      (
        await resolveStartup(
          () => ({}),
          async () => null,
        )
      ).source,
    ).toBe('manual');
  });
  test('never combines a partial environment connection with saved addresses', async () => {
    const result = await resolveStartup(
      () => ({ BUCK5_DAEMON_HOST: environment.BUCK5_DAEMON_HOST }),
      async () => saved,
    );
    expect(result.endpoints).toEqual(saved);
    expect(result.context).toBeNull();
    expect(result.warning).toContain('incomplete');
  });
  test('reports unavailable add-ons while retaining manual and saved connection support', async () => {
    const result = await resolveStartup(
      () => {
        throw new Error('Native load failed');
      },
      async () => saved,
    );
    expect(result.source).toBe('saved');
    expect(result.warning).toBe('Native load failed');
    const corrupt = await resolveStartup(
      () => ({}),
      async () => {
        throw new Error('Bad JSON');
      },
    );
    expect(corrupt.source).toBe('manual');
    expect(corrupt.warning).toContain('Saved connection');
  });
  test('limits returned data to BUCK5 launch fields and rejects invalid data', () => {
    expect(
      parseLaunchContext({ ...environment, PRIVATE_TOKEN: 'ignored' }),
    ).not.toHaveProperty('PRIVATE_TOKEN');
    for (const input of [
      null,
      [],
      'text',
      { BUCK_PROJECT: 'x\n' },
      { BUCK_SOFTWARE_ID: 12 },
      { ...environment, BUCK5_DAEMON_HOST: 'https://example.com:443' },
    ])
      expect(() => parseLaunchContext(input)).toThrow();
    expect(
      parseLaunchContext({ BUCK_PROJECT: 'POST_SANDBOX' })?.endpoints,
    ).toBeUndefined();
  });
});
