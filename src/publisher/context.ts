import {
  type Client,
  postAdvancedTraverseByKey,
  postTemplatesFormat,
} from '@buck5/uxp-client';
import type { LaunchContext } from '../connection/launch-context';
import { canonicalPath } from '../paths';
import { localTemplatesEnabled } from '../templates/local';
import type { EditContext, Entity } from './types';

function entity(value: unknown): Entity {
  const v = value as {
    _key?: unknown;
    type?: unknown;
    data?: { name?: unknown };
  };
  if (
    !v ||
    !['string', 'number'].includes(typeof v._key) ||
    typeof v.type !== 'string' ||
    typeof v.data?.name !== 'string'
  )
    throw new Error('BUCK5 returned incomplete context data.');
  return { id: String(v._key), name: v.data.name, type: v.type };
}
function traverseEntities(value: unknown, type: string): Entity[] {
  if (!Array.isArray(value))
    throw new Error(`BUCK5 returned an invalid ${type} list.`);
  const items = value.map(entity);
  if (items.some((item) => item.type !== type))
    throw new Error(`BUCK5 returned an unexpected item in the ${type} list.`);
  return items;
}

function renderToken(value: string) {
  const token = Array.from(value.trim())
    .map((char) =>
      char.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(char) ? '_' : char,
    )
    .join('')
    .replace(/[. ]+$/, '');
  if (!token || token === '.' || token === '..')
    throw new Error(
      'The Edit and Task must have valid names for an output file.',
    );
  return token;
}

export const contextApi = {
  async versions(client: Client, task: string): Promise<number[]> {
    const { data } = await postAdvancedTraverseByKey({
      client,
      path: { key: task },
      body: {
        query: "# -($Child, 1)> item.type == 'Version' VIEW item",
      },
    });
    if (!Array.isArray(data))
      throw new Error('Could not check existing Aquarium versions.');
    return data.map((item) => {
      const name = (item as { data?: { name?: unknown } }).data?.name;
      if (typeof name !== 'string' || !/^v?\d+$/i.test(name))
        throw new Error(
          'An existing Aquarium version has an unrecognized name; check the Task before publishing.',
        );
      const version = Number(name.replace(/^v/i, ''));
      if (!Number.isSafeInteger(version) || version < 1)
        throw new Error('Invalid Aquarium version.');
      return version;
    });
  },
  launchProject(context: LaunchContext | null): Entity {
    if (!context?.projectName || !context.projectId)
      throw new Error(
        'Launch Premiere from BUCK5 with BUCK_PROJECT and BUCK_PROJECT_ID (or BUCK5_PROJECT_ID) to select a publishing production.',
      );
    return {
      id: context.projectId,
      name: context.projectName,
      type: 'Project',
    };
  },
  async edits(client: Client, project: string) {
    const { data } = await postAdvancedTraverseByKey({
      client,
      path: { key: project },
      body: { query: "# -($Child, 2)> item.type == 'Edit' VIEW item" },
    });
    return traverseEntities(data, 'Edit');
  },
  async tasks(client: Client, edit: string) {
    const { data } = await postAdvancedTraverseByKey({
      client,
      path: { key: edit },
      body: { query: '# -()> 0,0 $Task VIEW item' },
    });
    return traverseEntities(data, 'Task');
  },
  async validate(client: Client, context: EditContext) {
    const edits = await this.edits(client, context.project.id);
    if (!edits.some((item) => item.id === context.edit.id))
      throw new Error(
        'The selected Edit does not belong to this production. Refresh context.',
      );
    const tasks = await this.tasks(client, context.edit.id);
    if (!tasks.some((item) => item.id === context.task.id))
      throw new Error(
        'The selected task does not belong to this Edit. Refresh context.',
      );
    return context;
  },
  /** Format a render path using the temporary Shot template mapping. */
  async formatRenderPath(
    client: Client,
    context: EditContext,
    extension: string,
    version: string,
  ) {
    const ext = extension.replace(/^\./, '').toLowerCase();
    if (!/^[a-z0-9]+$/.test(ext)) throw new Error('Invalid render extension.');
    if (
      version !== '*' &&
      (!/^\d+$/.test(version) ||
        Number(version) < 1 ||
        !Number.isSafeInteger(Number(version)))
    )
      throw new Error('Invalid render version.');
    const output = `${renderToken(context.edit.name)}_${renderToken(context.task.name)}`;
    if (localTemplatesEnabled) {
      const { data } = await postTemplatesFormat({
        client,
        body: {
          templateName: 'ppro_edit_render',
          data: {
            project: context.project.name,
            edit: context.edit.name,
            task: context.task.name,
            network_share: 'buck',
            version,
            extension: ext,
          },
        },
      });
      return canonicalPath(data.output);
    }
    const stem = `${output}_v${version === '*' ? '*' : version.padStart(3, '0')}`;
    const { data } = await postTemplatesFormat({
      client,
      body: {
        templateName: 'dcc_shot_movie_render',
        data: {
          project: context.project.name,
          software: 'ppro',
          // Temporary compatibility with the existing render template only.
          shot: context.edit.name,
          task: context.task.name,
          // The legacy Shot template still requires this token. Its directory
          // is removed below; it is not an Aquarium sequence selection.
          sequence: 'edits',
          output,
          extension: ext,
          network_share: 'buck',
          version,
        },
      },
    });
    if (!data.output || typeof data.output !== 'string')
      throw new Error('BUCK5 returned an empty render output path.');
    // Adapt the temporary Shot template's category and final names for Edits,
    // removing its Sequence directory from the Edit render hierarchy.
    // Match the structural slot, so a project/sequence/Edit named "shots"
    // keeps its name. Native mount prefixes are preserved by canonicalPath.
    const parts = canonicalPath(data.output).split('/');
    if (parts.length < 4 || !parts.at(-1)?.endsWith(`.${ext}`))
      throw new Error('BUCK5 returned an invalid render template path.');
    const category = parts.length - 8;
    if (
      parts[category - 1] === 'Production' &&
      ['shots', 'edits'].includes(parts[category]) &&
      parts.at(-4) === 'ppro' &&
      parts.at(-3) === 'render'
    ) {
      parts[category] = 'edits';
      parts.splice(category + 1, 1);
    }
    return [...parts.slice(0, -2), stem, `${stem}.${ext}`].join('/');
  },
};
