import type { BridgeSession } from '../connection/bridge';
import { pausePublisherStep } from './development';
import { rangeInfo, validatePlan } from './model';
import type { ExportPlan, PublisherHost } from './types';
export function attachPublisher(
  session: BridgeSession,
  plan: ExportPlan,
  host: PublisherHost,
  validateContext: () => Promise<unknown>,
  report: (message: string) => void,
) {
  const validate = async () => {
    if (session.closed) throw new Error('Publisher closed.');
    validatePlan(plan, await host.inspect());
    await validateContext();
    if (session.closed) throw new Error('Publisher closed.');
    return rangeInfo(plan.sequence, plan.range);
  };
  const id = `premiere:${plan.project.id}:${plan.sequence.id}`;
  session.handle('context', () => ({
    host: 'premierepro',
    // Desktop auto-resolves full_path and overwrites workfileContext. This preview
    // supplies the explicitly selected Edit/task; source_path retains the host file.
    full_path: '',
    source_path: plan.project.path,
    workfileContext: Object.fromEntries(
      Object.entries(plan.context).map(([key, item]) => [
        key,
        { _key: item.id, type: item.type, data: { name: item.name } },
      ]),
    ),
    project: plan.context.project.name,
    project_id: plan.context.project.id,
  }));
  session.handle('configuration', () => ({
    title: 'Premiere export preview',
    description:
      'Inspect the selected sequence and validate its settings. Use Test export in Premiere. Publish registration is not enabled.',
  }));
  session.handle('publish_items', async () => {
    const range = await validate();
    return {
      value: [
        {
          id,
          title: plan.sequence.name,
          label: `${plan.context.edit.name} / ${plan.context.task.name}`,
          description: `${plan.sequence.width} × ${plan.sequence.height} · ${range.fps.toFixed(3)} fps · ${range.frames} frames\nPreset: ${plan.presetPath}\nBUCK5 output: ${plan.outputPath ?? plan.outputFolder}`,
          active: true,
          isRoot: true,
          hidden: false,
          locked: true,
          phases: ['validating'],
          actions: [{ id: 'validate', label: 'Validate selection' }],
          children: [],
        },
      ],
    };
  });
  session.handle('run_action', async (payload) => {
    const value = payload as { item?: string; action?: string };
    if (value?.item !== id || value.action !== 'validate')
      throw new Error('Unsupported Publisher action.');
    await validate();
    report('Publisher selection and Edit/task context validated.');
    return { value: true };
  });
  session.handle('has_filename', () => ({ value: !!plan.project.path }));
  // Do not pretend that the current project is saved; this inspection driver never saves it.
  session.handle('is_saved', () => ({ value: false }));
  session.handle('save_file', () => {
    report(
      'Desktop publishing is not enabled yet. Use Test export in the Premiere panel.',
    );
    return { value: false };
  });
  session.handle('publish', async (payload) => {
    const value = payload as {
      item?: string;
      phase?: string;
      context?: Record<string, unknown>;
    };
    const context =
      value?.context && typeof value.context === 'object' ? value.context : {};
    try {
      if (value?.item !== id || value.phase !== 'validating')
        throw new Error(
          'Only selection validation is available. Export and publish registration are not run by this preview.',
        );
      await pausePublisherStep(() => session.closed);
      await validate();
      return {
        context,
        result: {
          status: 'success',
          message: 'Sequence and context validated.',
        },
      };
    } catch (error) {
      return {
        context,
        result: {
          status: 'failed',
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }
  });
}
