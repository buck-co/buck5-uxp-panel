import type { BridgeSession } from '../connection/bridge';
import {
  type PipelineProject,
  projectPath,
  type WorkfileAccess,
  type WorkfileHost,
  type WorkfileTool,
} from './types';

export const workfileSettings = {
  template_mapping: { Shot: 'ae_shot_workfile' },
  extensions: ['Premiere Pro Project;.prproj'],
  default_extension: '.prproj',
  entity_types: ['Shot'],
  show_my_tasks: true,
  open_options: [],
};
type ObjectPayload = Record<string, unknown>;
function object(payload: unknown): ObjectPayload {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    throw new Error('Invalid workfile request.');
  return payload as ObjectPayload;
}
export class WorkfileDriver {
  private busy = false;
  constructor(
    private host: WorkfileHost,
    private files: WorkfileAccess,
    private report: (message: string) => void,
  ) {}
  async attach(
    session: BridgeSession,
    tool: WorkfileTool,
    pipeline: PipelineProject,
    launchNew: (options: Record<string, unknown>) => Promise<void>,
  ) {
    let binding = await this.host.current();
    const assertCurrent = async () => {
      if (session.closed) throw new Error('The workfile dialog was closed.');
      const current = await this.host.current();
      if (session.closed) throw new Error('The workfile dialog was closed.');
      if (current?.id !== binding?.id || current?.path !== binding?.path)
        throw new Error(
          'The active Premiere project changed. Reopen the workfile dialog.',
        );
      return current;
    };
    const mutate = async (action: () => Promise<void>) => {
      if (this.busy) throw new Error('Another workfile operation is running.');
      this.busy = true;
      try {
        await assertCurrent();
        await action();
        binding = await this.host.current();
      } finally {
        this.busy = false;
      }
    };
    session.handle('context', async () => {
      await assertCurrent();
      return {
        host: 'premierepro',
        full_path: binding?.path ?? '',
        project: pipeline.name,
        project_id: pipeline.id,
      };
    });
    session.handle('settings', () => workfileSettings);
    session.handle('is_file_saved', async () => ({
      value: !(await assertCurrent()),
    }));
    session.handle('save_file', async (payload) => {
      try {
        await mutate(async () => {
          if (tool === 'OpenDialog') {
            if (!binding) return;
            await this.host.save(binding);
          } else {
            const data = object(payload);
            if (data.create_new_file === true)
              throw new Error('Use New workfile for project creation.');
            const path = projectPath(data.target_path);
            if (!binding)
              throw new Error('No Premiere project is open. Use New workfile.');
            await this.files.prepare(path, data.overwrite === true);
            await assertCurrent();
            await this.host.saveAs(binding, path);
            await this.files.verify(path);
          }
        });
        this.report('Workfile saved.');
        return tool === 'OpenDialog' ? { value: true } : { status: 'success' };
      } catch (error) {
        this.report(error instanceof Error ? error.message : String(error));
        if (tool === 'OpenDialog') throw error;
        return { status: 'failed' };
      }
    });
    if (tool === 'OpenDialog')
      session.handle('open_file', async (payload) => {
        try {
          const data = object(payload);
          const path = projectPath(data.filepath);
          await mutate(async () => {
            await this.files.readable(path);
            await assertCurrent();
            await this.host.open(path);
          });
          this.report('Workfile opened.');
          return { value: true };
        } catch (error) {
          this.report(error instanceof Error ? error.message : String(error));
          throw error;
        }
      });
    if (tool === 'SaveDialog')
      session.handle('create_file', async (payload) => {
        try {
          const data = object(payload),
            path = projectPath(data.target_path);
          const template = data.template_path
            ? projectPath(data.template_path)
            : undefined;
          await mutate(async () => {
            await this.files.prepare(path, data.overwrite === true);
            if (template) await this.files.readable(template);
            await assertCurrent();
            await this.host.create(path, template);
            await this.files.verify(path);
          });
          this.report('New workfile created.');
          return { status: 'success' };
        } catch (error) {
          this.report(error instanceof Error ? error.message : String(error));
          return { status: 'failed' };
        }
      });
    if (tool === 'OpenDialog')
      session.handle('launch_app', async (payload) => {
        await assertCurrent();
        const data = object(payload);
        if (data.appName !== 'SaveDialog')
          throw new Error('Unsupported tool launch.');
        const options = object(data.options);
        if (options.newFile !== true || typeof options.taskId !== 'string')
          throw new Error('Invalid New workfile request.');
        await launchNew({
          taskId: options.taskId,
          newFile: true,
          disableContextSwitch: true,
        });
        return { value: true };
      });
    return binding;
  }
}
