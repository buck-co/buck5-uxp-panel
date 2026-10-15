import type { BridgeSession } from '../connection/bridge';
import { samePath } from '../paths';
import {
  absolutePath,
  auditDependencies,
  type DependencyScan,
  dependencyCoverage,
} from './dependencies';
import { pausePublisherStep } from './development';
import { exportFilename, validateHostPlan } from './model';
import { publisherOperation } from './operation';
import type { RenderCompletion } from './render-events';
import type {
  ExportFolder,
  HostExportPlan,
  PickedFile,
  PublisherHost,
} from './types';

/** Native operations the Desktop Publisher driver needs from Premiere. */
export interface PublishHost extends PublisherHost {
  startQueue?(): Promise<boolean>;
  onRenderComplete?(listener: (result: RenderCompletion) => void): () => void;
  capabilities(): Promise<{ otio: boolean; ame: boolean }>;
  dependencies(plan: HostExportPlan): Promise<DependencyScan>;
  save(plan: HostExportPlan): Promise<void>;
  otio(plan: HostExportPlan, path: string): Promise<boolean>;
  queue(plan: HostExportPlan, path: string): Promise<boolean>;
}

export interface PublisherOptions {
  /** One plan per sequence; all from the same Premiere project. */
  plans: HostExportPlan[];
  /** Production media root used for dependency checks. */
  root: ExportFolder;
  /** Output folder for sequences without their own entry in `folders`. */
  folder: ExportFolder;
  folders?: Map<string, ExportFolder>;
  preset: PickedFile;
  host: PublishHost;
  report: (message: string) => void;
  /** Start the AME queue once every sequence's renders are queued. */
  startQueue?: boolean;
  /**
   * Aquarium registration and uploads. Off until the Version/attachment
   * contracts are confirmed; those steps then report "skipped".
   */
  aquarium?: boolean;
}

type Phase = 'setup' | 'validating' | 'publishing' | 'finalizing' | 'cleanup';
type Result = { status: 'success' | 'failed' | 'skipped'; message: string };
type Context = Record<string, unknown>;
type StepKey =
  | 'selection'
  | 'dependencies'
  | 'destination'
  | 'register'
  | 'otio'
  | 'upload'
  | 'ame'
  | 'preview'
  | 'uploadPreview'
  | 'finish';
interface Step {
  key: StepKey;
  title: string;
  phase: Phase;
  description: string;
  /** Aquarium steps run only when `aquarium` is enabled. */
  aquarium?: { pending: string };
}

const steps: Step[] = [
  {
    key: 'selection',
    title: 'Check timeline and export capabilities',
    phase: 'validating',
    description:
      'Bound project/sequence, selected video range, native OTIO and Media Encoder.',
  },
  {
    key: 'dependencies',
    title: 'Check media and proxy paths',
    phase: 'validating',
    description: dependencyCoverage,
  },
  {
    key: 'destination',
    title: 'Check preset and paired destinations',
    phase: 'validating',
    description:
      'MOV preset, accessible test folder, matching MOV/OTIO names and no existing outputs.',
  },
  {
    key: 'register',
    title: 'Create Aquarium Version',
    phase: 'publishing',
    description:
      'Pending the Desktop Edit/Version contract. No Aquarium write.',
    aquarium: { pending: 'Rehearsal: no Aquarium Version created.' },
  },
  {
    key: 'otio',
    title: 'Export and verify local OTIO',
    phase: 'publishing',
    description:
      'Write the selected full timeline and verify a nonempty OTIO Timeline document.',
  },
  {
    key: 'upload',
    title: 'Upload OTIO to Aquarium',
    phase: 'publishing',
    description: 'Pending the attachment contract. No upload.',
    aquarium: {
      pending: 'Rehearsal: OTIO remains local; no Aquarium upload.',
    },
  },
  {
    key: 'ame',
    title: 'Submit matching MOV to Media Encoder',
    phase: 'publishing',
    description:
      'Submit only after local OTIO verification. Queue acceptance does not prove render completion.',
  },
  {
    key: 'preview',
    title: 'Make preview MP4',
    phase: 'publishing',
    description:
      'Queue the same selected video range with BUCK_H264_10Mbps.epr. Does not wait for the MOV render. Queue acceptance is not render completion.',
  },
  {
    key: 'uploadPreview',
    title: 'Upload preview file to Aquarium',
    phase: 'publishing',
    description:
      'Pending: upload the completed MP4 as a Media child of the same Version as the OTIO.',
    aquarium: {
      pending:
        'Preview upload is not implemented: a verified MP4 and Version/media upload contract are required.',
    },
  },
  {
    key: 'finish',
    title: 'Report local rehearsal result',
    phase: 'finalizing',
    description:
      'Keep local files. Aquarium registration and upload remain skipped.',
  },
];
const step = (key: StepKey) => steps.find((item) => item.key === key) as Step;
const success = (message: string): Result => ({ status: 'success', message });
const skipped = (message: string): Result => ({ status: 'skipped', message });

/** Everything one sequence's run knows. Never restored from Desktop's context. */
interface RunState {
  saved: boolean;
  names: { video: string; otio: string; preview: string };
  validated: { dependencies: boolean; destination: boolean };
  otio: { attempted: boolean; verified: boolean };
  mov: { attempted: boolean; queued: boolean };
  preview: { attempted: boolean; queued: boolean };
  results: Partial<Record<StepKey | 'request', Result>>;
}

/** Desktop only understands entities it can resolve: skip incomplete ones. */
function workfileContext(context: HostExportPlan['context']) {
  if (!context) return {};
  return Object.fromEntries(
    Object.entries(context)
      .filter(([, entity]) => entity?.id && entity.type)
      .map(([key, entity]) => [
        key,
        { _key: entity.id, type: entity.type, data: { name: entity.name } },
      ]),
  );
}

/** One sequence: its steps, its state and its Desktop report rows. */
function createSequenceRun(
  input: HostExportPlan,
  label: string,
  options: PublisherOptions,
  folder: ExportFolder,
  isClosed: () => boolean,
) {
  const { root, preset, host } = options;
  const report = (message: string) => options.report(`[${label}] ${message}`);
  const plan: HostExportPlan = {
    ...input,
    project: { ...input.project },
    sequence: { ...input.sequence },
    context: input.context && { ...input.context },
  };
  const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const id = `premiere-rehearsal:${plan.project.id}:${plan.sequence.id}:${runId}`;
  const state: RunState = {
    saved: false,
    names: { video: '', otio: '', preview: '' },
    validated: { dependencies: false, destination: false },
    otio: { attempted: false, verified: false },
    mov: { attempted: false, queued: false },
    preview: { attempted: false, queued: false },
    results: {},
  };
  const path = (name: string) =>
    `${folder.nativePath.replace(/[\\/]$/, '')}/${name}`;
  function open() {
    if (isClosed()) throw new Error('Publisher closed.');
  }

  async function selection() {
    open();
    validateHostPlan(plan, await host.inspect());
    const capabilities = await host.capabilities();
    if (!capabilities.otio)
      throw new Error('Native OTIO export requires Premiere 26.2 or newer.');
    if (!capabilities.ame)
      throw new Error('Adobe Media Encoder is not available.');
    open();
    return success(
      'Selected video range and native export capabilities checked.',
    );
  }
  async function dependencies() {
    state.validated.dependencies = false;
    await selection();
    await root.getEntries();
    const scan = auditDependencies(
      await host.dependencies(plan),
      root.nativePath,
    );
    await selection();
    if (scan.issues.length)
      throw new Error(
        `${scan.issues.length} media path issue(s).\nSelected folder: ${scan.root}\nMapped project folder: ${scan.canonicalRoot}\n${scan.issues.join('\n')}`,
      );
    state.validated.dependencies = true;
    return success(
      `${scan.files.length} media/proxy paths in ${scan.sequences} sequence(s) are under ${absolutePath(root.nativePath)}. ${dependencyCoverage}`,
    );
  }
  async function destination() {
    state.validated.destination = false;
    await selection();
    if (
      !samePath(folder.nativePath, plan.outputFolder) ||
      !samePath(preset.nativePath, plan.presetPath)
    )
      throw new Error('Preset or output folder changed. Reopen Publisher.');
    if ((await preset.getMetadata()).size <= 0)
      throw new Error('Preset is empty or unavailable.');
    if ((await host.extension(plan)).replace(/^\./, '').toLowerCase() !== 'mov')
      throw new Error('Choose a MOV export preset.');
    if (
      plan.previewPresetPath &&
      (await host.extension({ ...plan, presetPath: plan.previewPresetPath }))
        .replace(/^\./, '')
        .toLowerCase() !== 'mp4'
    )
      throw new Error(
        'The preview preset must produce MP4. Keep the MOV preset separate.',
      );
    const names = state.names;
    if (!names.video) {
      names.video = plan.outputPath
        ? (plan.outputPath.replace(/\\/g, '/').split('/').pop() ?? '')
        : exportFilename(plan, 'mov', runId);
      if (!names.video || !/\.mov$/i.test(names.video))
        throw new Error('The resolved output path is not a MOV.');
      names.otio = names.video.replace(/\.mov$/i, '.otio');
      names.preview = names.video.replace(/\.mov$/i, '.mp4');
    }
    const entries = await folder.getEntries();
    const exists = (name: string) => entries.some((file) => file.name === name);
    if (!state.mov.attempted && exists(names.video))
      throw new Error(`Video destination exists: ${path(names.video)}`);
    if (!state.otio.attempted && exists(names.otio))
      throw new Error(`OTIO destination exists: ${path(names.otio)}`);
    if (
      plan.previewPresetPath &&
      !state.preview.attempted &&
      exists(names.preview)
    )
      throw new Error(`MP4 destination exists: ${path(names.preview)}`);
    open();
    state.validated.destination = true;
    return success(`MOV: ${path(names.video)}\nOTIO: ${path(names.otio)}`);
  }
  async function verifyOtio() {
    const file = (await folder.getEntries()).find(
      (file) => file.name === state.names.otio,
    );
    if (!file || (await file.getMetadata()).size <= 0 || !file.read)
      throw new Error(
        `A readable, nonempty OTIO is required at ${path(state.names.otio)}.`,
      );
    const text = await file.read();
    if (typeof text !== 'string')
      throw new Error('OTIO could not be read as text.');
    const document = JSON.parse(text) as {
      OTIO_SCHEMA?: string;
      tracks?: unknown;
    };
    if (
      !document ||
      !/^Timeline\.\d+$/.test(document.OTIO_SCHEMA ?? '') ||
      !document.tracks
    )
      throw new Error('Exported OTIO is not a Timeline document.');
  }
  /** Re-check everything an export depends on, immediately before it runs. */
  async function readyToExport() {
    if (!state.saved)
      throw new Error(
        'Start with Desktop Publish so the source project is saved first.',
      );
    if (!state.validated.dependencies || !state.validated.destination)
      throw new Error('Run all validations before export.');
  }
  async function otio() {
    if (state.otio.verified) {
      await verifyOtio();
      return success(`Existing OTIO verified: ${path(state.names.otio)}`);
    }
    if (state.otio.attempted)
      throw new Error(
        'OTIO export was already attempted. Inspect the output folder and reopen Publisher; it will not be overwritten automatically.',
      );
    await dependencies();
    await destination();
    open();
    state.otio.attempted = true;
    if (!(await host.otio(plan, path(state.names.otio))))
      throw new Error('Premiere cancelled or rejected OTIO export.');
    await verifyOtio();
    open();
    state.otio.verified = true;
    return success(`Local OTIO verified: ${path(state.names.otio)}`);
  }
  /** MOV and MP4 share the same once-only submission rules. */
  async function submit(
    job: { attempted: boolean; queued: boolean },
    file: string,
    jobPlan: HostExportPlan,
    kind: 'MOV' | 'MP4',
  ) {
    if (job.queued)
      return success(
        kind === 'MOV'
          ? `Already submitted once: ${path(file)}. Check Media Encoder; no duplicate was queued.`
          : `MP4 already queued: ${path(file)}. No duplicate submitted.`,
      );
    if (job.attempted)
      throw new Error(
        kind === 'MOV'
          ? `Submission outcome is uncertain. Check Media Encoder for ${path(file)} before publishing again. Automatic retry is disabled.`
          : 'MP4 submission outcome is uncertain. Inspect Media Encoder before reopening Publisher; automatic retry is disabled.',
      );
    if (!state.otio.verified)
      throw new Error(
        `Export and verify OTIO before ${kind === 'MOV' ? 'Media Encoder' : 'preview'} submission.`,
      );
    await dependencies();
    await verifyOtio();
    await destination();
    open();
    job.attempted = true;
    if (!(await host.queue(jobPlan, path(file))))
      throw new Error(
        `Premiere did not confirm ${kind} submission. Check Media Encoder for ${path(file)} before retrying.`,
      );
    job.queued = true;
    return success(
      `${kind} accepted by Media Encoder: ${path(file)}. Rendering is not yet verified.`,
    );
  }

  async function execute(key: StepKey): Promise<Result> {
    const current = step(key);
    if (current.aquarium && !options.aquarium)
      return skipped(current.aquarium.pending);
    switch (key) {
      case 'selection':
        return selection();
      case 'dependencies':
        return dependencies();
      case 'destination':
        return destination();
      case 'otio':
        await readyToExport();
        return otio();
      case 'ame':
        await readyToExport();
        return submit(state.mov, state.names.video, plan, 'MOV');
      case 'preview':
        await readyToExport();
        if (!plan.previewPresetPath)
          return skipped(
            'No MP4 preview preset captured in this session. Reopen Publisher.',
          );
        return submit(
          state.preview,
          state.names.preview,
          {
            ...plan,
            presetPath: plan.previewPresetPath,
            outputPath: path(state.names.preview),
          },
          'MP4',
        );
      case 'finish':
        if (!state.mov.queued)
          return skipped(
            'Media Encoder submission was not confirmed; no completed video publish is reported.',
          );
        return success(
          `Local files queued: ${path(state.names.video)}. OTIO: ${path(state.names.otio)}. MP4: ${state.preview.queued ? `${path(state.names.preview)} queued` : 'not queued'}. Check Media Encoder for completion. Aquarium uploads were skipped.`,
        );
      default:
        throw new Error(`${current.title} is not available yet.`);
    }
  }

  /** Desktop's run context for this sequence: derived, never trusted back. */
  function snapshot() {
    return {
      runId,
      mediaRoot: root.nativePath,
      canonicalMediaRoot: absolutePath(root.nativePath),
      sourcePath: plan.project.path,
      videoPath: state.names.video ? path(state.names.video) : null,
      otioPath: state.names.otio ? path(state.names.otio) : null,
      queued: state.mov.queued,
      previewPath: state.names.preview ? path(state.names.preview) : null,
      previewAttempted: state.preview.attempted,
      previewQueued: state.preview.queued,
      results: { ...state.results },
    };
  }

  async function publish(item: unknown, phase: unknown) {
    let key: StepKey | 'request' = 'request';
    let result: Result;
    try {
      open();
      const current = steps.find(
        (step) => item === `${id}:${step.key}` && phase === step.phase,
      );
      if (!current) throw new Error('Unknown Publisher item or phase.');
      key = current.key;
      const stepKey = current.key;
      result = await publisherOperation(async () => {
        await pausePublisherStep(isClosed);
        return execute(stepKey);
      });
    } catch (error) {
      result = {
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      };
    }
    state.results[key] = result;
    report(`${key}: ${result.message}`);
    return { result, snapshot: snapshot() };
  }

  /** Desktop flattens groups during execution, so every row carries the label. */
  function items() {
    const row = (current: Step) => ({
      id: `${id}:${current.key}`,
      title: `${label} — ${current.title}`,
      label:
        current.aquarium && !options.aquarium
          ? 'Pending integration · skipped'
          : 'Local rehearsal',
      description: current.description,
      active: true,
      isRoot: false,
      hidden: false,
      locked: current.phase === 'validating',
      phases: [current.phase],
      children: [],
    });
    const rows = (keys: StepKey[]) => keys.map((key) => row(step(key)));
    return {
      id,
      title: `${label} — ${plan.sequence.name} · LOCAL REHEARSAL`,
      label: options.aquarium ? 'Aquarium publish' : 'No Aquarium publish',
      description: `Project folder for path checks: ${root.nativePath}\nOutput: ${folder.nativePath}\n${dependencyCoverage}`,
      active: true,
      isRoot: true,
      hidden: false,
      locked: true,
      phases: [],
      children: [
        ...rows(['selection', 'dependencies', 'destination', 'otio', 'ame']),
        {
          id: `${id}:aquarium`,
          title: `${label} — Publish to Aquarium`,
          label: options.aquarium
            ? 'Aquarium Version and uploads'
            : 'Local MP4 enabled · Aquarium uploads pending',
          description:
            'Preview exports the same timeline independently of MOV completion. MP4 upload must wait for its own render completion.',
          active: true,
          isRoot: false,
          hidden: false,
          locked: false,
          phases: [],
          children: rows(['register', 'upload', 'preview', 'uploadPreview']),
        },
        row(step('finish')),
      ],
    };
  }

  return {
    id,
    plan,
    label,
    state,
    items,
    publish,
    snapshot,
    validateSource: selection,
    workfileContext: () => workfileContext(plan.context),
  };
}

function validateBatch(options: PublisherOptions) {
  const { plans, preset, folder, folders } = options;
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
        (folders?.get(plan.sequence.id) ?? folder).nativePath,
      )
    )
      throw new Error(
        'Batch sequences must use the shared MOV preset, export range and their assigned output folders.',
      );
  }
}

/**
 * Drives Desktop's Publisher window for one or more sequences: one saved source
 * project, one report root per sequence, independent execution state.
 */
export function attachPublisher(
  session: Pick<BridgeSession, 'closed' | 'handle'>,
  options: PublisherOptions,
) {
  validateBatch(options);
  const { plans, host, report } = options;
  const isClosed = () => session.closed;
  const runs = plans.map((plan, index) =>
    createSequenceRun(
      plan,
      `${index + 1}/${plans.length} - ${plan.sequence.name}`,
      options,
      options.folders?.get(plan.sequence.id) ?? options.folder,
      isClosed,
    ),
  );
  const source = runs[0].plan;
  function open() {
    if (session.closed) throw new Error('Publisher closed.');
  }

  let queueStart: Promise<string | null> | undefined;
  /** Start AME once, after every sequence's renders are queued. Never fails a step. */
  async function startQueueWhenReady(): Promise<string | null> {
    if (
      !options.startQueue ||
      !runs.every(
        (run) =>
          run.state.mov.queued &&
          (!run.plan.previewPresetPath || run.state.preview.queued),
      )
    )
      return null;
    // Keep the outcome so repeated Desktop steps never restart the global queue.
    queueStart ??= (async () => {
      try {
        if (!host.startQueue || !(await host.startQueue()))
          throw new Error('Media Encoder did not confirm starting the queue.');
        report('Media Encoder render queue started.');
        return null;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const warning = `Renders are queued, but the queue was not started (${reason}). Start it in Media Encoder.`;
        report(warning);
        return warning;
      }
    })();
    return queueStart;
  }

  session.handle('configuration', () => ({
    title: `Premiere rehearsal · ${runs.length} sequence(s) · local files only`,
    description:
      'Validate checks every selected sequence. Publish saves the project once, then exports OTIO and queues independent MOV and MP4 exports per sequence. Aquarium uploads are skipped. A failure stops later exports; already queued jobs remain in Media Encoder.',
    features: { comments: false, thumbnails: false },
  }));
  session.handle('context', () => {
    const context = {
      host: 'premierepro',
      // The open .prproj every sequence in this run belongs to.
      full_path: source.project.path,
      source_path: source.project.path,
      workfileContext: runs[0].workfileContext(),
      project: source.context?.project.name ?? '',
      project_id: source.context?.project.id ?? '',
      rehearsal: !options.aquarium,
    };
    // The HostContext Desktop receives; needed while diagnosing Desktop 0.13.26.
    console.info(
      '[BUCK5 Publisher] context_response',
      JSON.stringify(context, null, 2),
    );
    return context;
  });
  session.handle('is_saved', () => ({ value: false }));
  session.handle('has_filename', async () => {
    open();
    for (const run of runs) validateHostPlan(run.plan, await host.inspect());
    return { value: true };
  });
  session.handle('save_file', async () => {
    try {
      await publisherOperation(async () => {
        open();
        for (const run of runs) run.state.saved = false;
        for (const run of runs) await run.validateSource();
        await host.save(source);
        for (const run of runs) await run.validateSource();
        open();
        for (const run of runs) run.state.saved = true;
      });
      report(`Premiere project saved once for ${runs.length} sequence(s).`);
      return { value: true };
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
      return { value: false };
    }
  });
  session.handle('publish_items', () => {
    open();
    return { value: runs.map((run) => run.items()) };
  });
  session.handle('publish', async (payload) => {
    const request = payload as {
      item?: unknown;
      phase?: unknown;
      context?: unknown;
    } | null;
    const context: Context =
      request?.context &&
      typeof request.context === 'object' &&
      !Array.isArray(request.context)
        ? (request.context as Context)
        : {};
    try {
      open();
      const run = runs.find(
        (run) =>
          typeof request?.item === 'string' &&
          request.item.startsWith(`${run.id}:`),
      );
      if (!run) throw new Error('Unknown Publisher sequence or item.');
      const { result, snapshot } = await run.publish(
        request?.item,
        request?.phase,
      );
      const warning =
        result.status === 'success' ? await startQueueWhenReady() : null;
      return {
        context: {
          ...context,
          premiereRehearsal: snapshot,
          premiereRehearsals: Object.fromEntries(
            runs
              .filter((item) => Object.keys(item.state.results).length)
              .map((item) => [item.plan.sequence.id, item.snapshot()]),
          ),
        },
        result: {
          ...result,
          message: `[${run.label}] ${result.message}${warning ? `\n${warning}` : ''}`,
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
  return { runs: runs.map((run) => ({ id: run.id, label: run.label })) };
}
