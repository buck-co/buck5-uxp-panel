import {
  type Client,
  getProjects,
  getProjectsByProjectIdPathByItemId,
  getProjectsByProjectIdSequences,
  getSequencesBySequenceIdShots,
  getShotsByShotIdTasks,
  postTemplatesResolve,
} from '@buck5/uxp-client';
import { canonicalPath } from '../paths';
import type { Entity, ShotContext } from './types';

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
export const contextApi = {
  async projects(client: Client) {
    return (await getProjects({ client })).data.map(entity);
  },
  async sequences(client: Client, project: string) {
    return (
      await getProjectsByProjectIdSequences({
        client,
        path: { project_id: project },
      })
    ).data.map(entity);
  },
  async shots(client: Client, sequence: string) {
    return (
      await getSequencesBySequenceIdShots({
        client,
        path: { sequence_id: sequence },
      })
    ).data.map(entity);
  },
  async tasks(client: Client, shot: string) {
    return (
      await getShotsByShotIdTasks({ client, path: { shot_id: shot } })
    ).data.map(entity);
  },
  async validate(client: Client, context: ShotContext) {
    const { data } = await getProjectsByProjectIdPathByItemId({
      client,
      path: { project_id: context.project.id, item_id: context.task.id },
    });
    const path = data.map(entity);
    for (const key of ['project', 'sequence', 'shot', 'task'] as const) {
      const match = path.find((item) => item.type.toLowerCase() === key);
      if (!match || match.id !== context[key].id)
        throw new Error(
          'The selected task does not belong to this production and Shot. Refresh context.',
        );
    }
    return context;
  },
  async resolve(client: Client, path: string): Promise<ShotContext> {
    const { data } = await postTemplatesResolve({
      client,
      body: { inputPath: canonicalPath(path) },
    });
    const output = data.output;
    const context = {
      project: entity(output.project),
      sequence: entity(output.sequence),
      shot: entity(output.shot),
      task: entity(output.task),
    };
    return this.validate(client, context);
  },
};
