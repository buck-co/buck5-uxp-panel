import type { BridgeSession } from '../connection/bridge';
import { samePath } from '../paths';
import { publisherOperation } from './operation';
import { attachRehearsal, type RehearsalHost } from './rehearsal';
import type { ExportFolder, HostExportPlan, PickedFile } from './types';

type Handler = (payload: unknown) => unknown | Promise<unknown>;
interface StepReply {
  context: Record<string, unknown>;
  result: { status: string; message: string };
}

/** One Desktop room, one saved source project, and independent execution state per sequence. */
export function attachRehearsalBatch(
  session: Pick<BridgeSession, 'closed' | 'handle'>,
  plans: HostExportPlan[],
  root: ExportFolder,
  folder: ExportFolder,
  preset: PickedFile,
  host: RehearsalHost,
  report: (message: string) => void,
) {
  if (!plans.length) throw new Error('Select at least one sequence.');
  const first = plans[0];
  if (new Set(plans.map((plan) => plan.sequence.id)).size !== plans.length)
    throw new Error('A sequence can only appear once in a batch.');
  for (const plan of plans) {
    if (
      plan.project.id !== first.project.id ||
      !samePath(plan.project.path, first.project.path)
    )
      throw new Error(
        'Batch sequences must belong to the same Premiere project.',
      );
    if (
      plan.range !== 'full' ||
      !samePath(plan.presetPath, preset.nativePath) ||
      !samePath(plan.outputFolder, folder.nativePath)
    )
      throw new Error(
        'Batch sequences must share the MOV preset, output folder and Full sequence range.',
      );
  }
  const source = {
    ...first,
    project: { ...first.project },
    sequence: { ...first.sequence },
  };
  const entries = plans.map((plan) => {
    const handlers = new Map<string, Handler>();
    const driver = attachRehearsal(
      {
        get closed() {
          return session.closed;
        },
        handle(name, handler) {
          handlers.set(name, handler);
        },
      },
      plan,
      root,
      folder,
      preset,
      host,
      (message) => report(`[${plan.sequence.name}] ${message}`),
    );
    return { ...driver, sequenceId: plan.sequence.id, handlers };
  });
  const states: Record<string, unknown> = {};
  function open() {
    if (session.closed) throw new Error('Publisher batch closed.');
  }
  session.handle('configuration', () => ({
    title: `Premiere rehearsal · ${entries.length} sequence(s) · local files only`,
    description:
      'Validate checks every selected sequence. Publish saves the project once, then exports OTIO and queues independent MOV and MP4 exports per sequence. Aquarium uploads are skipped. A failure stops later exports; already queued jobs remain in Media Encoder.',
    features: { comments: false, thumbnails: false },
  }));
  session.handle('context', () =>
    entries[0].handlers.get('context')?.(undefined),
  );
  session.handle('is_saved', () => ({ value: false }));
  session.handle('has_filename', async () => {
    open();
    for (const entry of entries)
      await entry.handlers.get('has_filename')?.(undefined);
    return { value: true };
  });
  session.handle('save_file', async () => {
    try {
      await publisherOperation(async () => {
        open();
        for (const entry of entries) entry.setSaved(false);
        for (const entry of entries) await entry.validateSource();
        await host.save(source);
        for (const entry of entries) await entry.validateSource();
        open();
        for (const entry of entries) entry.setSaved(true);
      });
      report(`Premiere project saved once for ${entries.length} sequence(s).`);
      return { value: true };
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
      return { value: false };
    }
  });
  session.handle('publish_items', async () => {
    open();
    const roots = await Promise.all(
      entries.map(async (entry) => {
        const result = (await entry.handlers.get('publish_items')?.(
          undefined,
        )) as { value: unknown[] };
        return result.value;
      }),
    );
    return { value: roots.flat() };
  });
  session.handle('publish', async (payload) => {
    const request = payload as { item?: unknown; context?: unknown } | null;
    const context =
      request?.context &&
      typeof request.context === 'object' &&
      !Array.isArray(request.context)
        ? (request.context as Record<string, unknown>)
        : {};
    try {
      open();
      const entry = entries.find(
        (entry) =>
          typeof request?.item === 'string' &&
          request.item.startsWith(`${entry.id}:`),
      );
      if (!entry) throw new Error('Unknown batch sequence or item.');
      const reply = (await entry.handlers.get('publish')?.(
        payload,
      )) as StepReply;
      states[entry.sequenceId] = reply.context.premiereRehearsal;
      return {
        ...reply,
        context: { ...reply.context, premiereRehearsals: { ...states } },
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
