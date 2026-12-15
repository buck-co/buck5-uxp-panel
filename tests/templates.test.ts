import { expect, test } from 'bun:test';
import {
  createClient,
  getStatus,
  postTemplatesFormat,
} from '@buck5/uxp-client';
import fixture from '../src/templates/fixture.json';
import {
  formatLocalTemplate,
  localTemplateFetch,
} from '../src/templates/local';

const data = {
  network_share: 'buck',
  project: 'POST_SANDBOX',
  editGroup: 'Campaign',
  edit: 'Launch',
  task: 'Online',
  version: '2',
  extension: 'mov',
};
const renderRoot =
  '/buck/work/current/POST_SANDBOX/Production/edits/render/Campaign/Launch/Online/ppro';
const root =
  '/buck/work/current/POST_SANDBOX/Production/edits/Launch/Online/ppro';

test('Edit fixture expands work, render and paired publish destinations', () => {
  expect(
    formatLocalTemplate('ppro_edit_workfile', { ...data, extension: 'prproj' }),
  ).toBe(`${root}/work/Launch_Online_v002.prproj`);
  expect(formatLocalTemplate('ppro_edit_render', data)).toBe(
    `${renderRoot}/Campaign_Launch_Online_v002/Campaign_Launch_Online_v002.mov`,
  );
  expect(
    formatLocalTemplate('ppro_edit_publish', { ...data, extension: 'otio' }),
  ).toBe(`${root}/publish/Launch_Online_v002/Launch_Online_v002.otio`);
  expect(
    formatLocalTemplate('ppro_edit_render', { ...data, version: '*' }),
  ).toBe(
    `${renderRoot}/Campaign_Launch_Online_v*/Campaign_Launch_Online_v*.mov`,
  );
  expect(formatLocalTemplate('ppro_edit_render', data, 'win32')).toStartWith(
    '//buck/work/current/',
  );
});

test('invalid context and recursive references fail explicitly', () => {
  for (const version of ['0', '../1', 'v001', '1.5'])
    expect(() =>
      formatLocalTemplate('ppro_edit_render', { ...data, version }),
    ).toThrow();
  expect(() =>
    formatLocalTemplate('ppro_edit_render', { ...data, edit: '' }),
  ).toThrow('Missing');
  expect(() => formatLocalTemplate('missing', data)).toThrow('Unknown');
  expect(() =>
    formatLocalTemplate('cycle', data, 'darwin', { cycle: '{@cycle}' }),
  ).toThrow('Cyclic');
  expect(
    formatLocalTemplate('ppro_edit_render', { ...data, edit: 'Launch/30' }),
  ).toContain('/Launch_30/Online/');
});

test('real generated client uses local Edit formatting and forwards other requests intact', async () => {
  const calls: string[] = [];
  const upstream = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ backend: true }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  const client = createClient({
    baseUrl: 'http://localhost:1234',
    fetch: localTemplateFetch(upstream),
    throwOnError: true,
  });
  const response = await postTemplatesFormat({
    client,
    body: { templateName: 'ppro_edit_render', data },
  });
  expect(response.data.output).toBe(
    `${renderRoot}/Campaign_Launch_Online_v002/Campaign_Launch_Online_v002.mov`,
  );
  expect(calls).toEqual([]);
  await getStatus({ client });
  await postTemplatesFormat({
    client,
    body: { templateName: 'ae_shot_workfile', data },
  });
  expect(calls).toEqual([
    'http://localhost:1234/status',
    'http://localhost:1234/templates/format',
  ]);
  await expect(
    postTemplatesFormat({
      client,
      body: { templateName: 'ppro_edit_unknown', data },
    }),
  ).rejects.toThrow('Unknown');
  expect(calls).toHaveLength(2);
});

test('Desktop handoff contains the exact executable fixture', async () => {
  const doc = await Bun.file(
    new URL('../docs/LOCAL_EDIT_TEMPLATES.md', import.meta.url),
  ).text();
  const json = doc.match(/```json\n([\s\S]*?)\n```/);
  expect(JSON.parse(json?.[1] ?? '{}')).toEqual(fixture);
});
