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
interface ReportItem {
  id: string;
  title: string;
  children: ReportItem[];
  [key: string]: unknown;
}

/** Desktop flattens groups during execution, so every row needs its own identity. */
function identifySequence(item: ReportItem, sequenceLabel: string): ReportItem {
  return {
    ...item,
    title: `${sequenceLabel} — ${item.title}`,
    children: item.children.map((child) =>
      identifySequence(child, sequenceLabel),
    ),
  };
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
  sequenceFolders?: Map<string, ExportFolder>,
  startQueue = false,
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
      plan.range !== first.range ||
      !samePath(plan.presetPath, preset.nativePath) ||
      !samePath(
        plan.outputFolder,
        (sequenceFolders?.get(plan.sequence.id) ?? folder).nativePath,
      )
    )
      throw new Error(
        'Batch sequences must use the shared MOV preset, export range and their assigned output folders.',
      );
  }
  const source = {
    ...first,
    project: { ...first.project },
    sequence: { ...first.sequence },
  };
  const entries = plans.map((plan, index) => {
    const sequenceLabel = `${index + 1}/${plans.length} - ${plan.sequence.name}`;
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
      sequenceFolders?.get(plan.sequence.id) ?? folder,
      preset,
      host,
      (message) => report(`[${sequenceLabel}] ${message}`),
    );
    return { ...driver, sequenceId: plan.sequence.id, sequenceLabel, handlers };
  });
  const states: Record<string, unknown> = {};
  let queueStart: Promise<void> | undefined;
  async function startWhenReady() {
    if (
      !startQueue ||
      !plans.every((plan) => {
        const state = states[plan.sequence.id] as
          | { queued?: boolean; previewQueued?: boolean }
          | undefined;
        return (
          state?.queued && (!plan.previewPresetPath || state.previewQueued)
        );
      })
    )
      return;
    // Keep the result, including failure, so repeated Desktop steps never
    // restart the global queue or resubmit already accepted renders.
    queueStart ??= (async () => {
      if (!host.startQueue || !(await host.startQueue()))
        throw new Error(
          'Media Encoder did not confirm starting the queue. Start it manually in Media Encoder.',
        );
      report('Media Encoder render queue started.');
    })();
    await queueStart;
  }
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
        )) as { value: ReportItem[] };
        return result.value.map((item) =>
          identifySequence(item, entry.sequenceLabel),
        );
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
      if (reply.result.status === 'success') await startWhenReady();
      return {
        ...reply,
        result: {
          ...reply.result,
          message: `[${entry.sequenceLabel}] ${reply.result.message}`,
        },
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
