import { version as panelVersion } from '../../package.json';
import type { BridgeSession } from '../connection/bridge';
import { canonicalPath, samePath } from '../paths';
import type { WorkProject } from '../workfiles/types';
import {
  absolutePath,
  auditDependencies,
  type DependencyScan,
  dependencyCoverage,
} from './dependencies';
import { pausePublisherStep } from './development';
import type { PublishJournal } from './journal';
import { exportFilename, validateHostPlan } from './model';
import { publisherOperation } from './operation';
import type { PublishRegistry, RenderOutput } from './registry';
import type { RenderCompletion } from './render-events';
import type { ReviewProgress } from './review';
import { type SettleOptions, waitForRender } from './settle';
import type {
  ExportFolder,
  HostExportPlan,
  PickedFile,
  PublisherHost,
} from './types';
import { currentWorkfileVersion, workfilePathAtVersion } from './version-up';

/** Native operations the Desktop Publisher driver needs from Premiere. */
export interface PublishHost extends PublisherHost {
  review?(
    plan: HostExportPlan,
    mov: string,
    closed: () => boolean,
    progress?: (event: ReviewProgress) => void,
  ): Promise<void>;
  startQueue?(closed: () => boolean): Promise<boolean>;
  prepareQueue?(
    count: number,
    closed: () => boolean,
  ): Promise<{
    wait(): Promise<void>;
    dispose(): void;
  }>;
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
  completed?: (path: string) => boolean;
  masters?: ReadonlyMap<string, PickedFile>;
  host: PublishHost;
  report: (message: string) => void;
  progress?: (event: ExportProgress | null) => void;
  /** Start the AME queue once every sequence's renders are queued. */
  startQueue?: boolean;
  /** Versioned server export, optionally with Aquarium delivery. Absent for local rehearsal. */
  production?: ProductionOptions;
  /** Opens a folder in Finder/Explorer for the "Open render folder" action. */
  reveal?: (path: string) => Promise<void>;
  /**
   * Whether BUCK5 resolves a path against a template. Desktop 0.13.26+ only
   * requests publish items after `templateResolve(full_path)` succeeds, so
   * `full_path` is the nearest resolvable path (see `hostFullPath`).
   */
  templateResolves?: (path: string) => Promise<boolean>;
}

export type ProductionOptions = (
  | { serverOnly: true; registry?: never; journal?: never }
  | { serverOnly?: false; registry: PublishRegistry; journal: PublishJournal }
) & {
  settle?: SettleOptions;
  /** Media Encoder reported this output path finished. */
  completed?: (path: string) => boolean;
  /** Save As before the first production export and return the verified active workfile. */
  versionUp(
    project: WorkProject,
    version: number,
    closed: () => boolean,
  ): Promise<WorkProject>;
};

/** Desktop's per-run choices, read from every `publish` request context. */
export type ExportProgress = ReviewProgress & {
  label: string;
  item: string;
  notifyDesktop: boolean;
};

interface RunFlags {
  progress?: boolean;
  comment?: string;
}
function runFlags(context: Record<string, unknown>): RunFlags {
  const comment =
    typeof context.publishComment === 'string'
      ? context.publishComment.trim()
      : '';
  return {
    progress: context.acceptsPublishProgress === true,
    ...(comment ? { comment } : {}),
  };
}

/**
 * The HostContext `full_path` Desktop's Publisher can resolve: the project file
 * if a template matches it, else its nearest resolvable parent folder (today
 * edit workfiles only match the `edits_work_task` folder). Candidates resolve in
 * parallel within `timeoutMs`, since Desktop times `context` out after 5 s. Null
 * when nothing resolves.
 */
export async function hostFullPath(
  path: string,
  resolves: (path: string) => Promise<boolean>,
  timeoutMs = 3000,
): Promise<string | null> {
  const candidates: string[] = [];
  for (
    let current = path.replace(/\/+$/, '');
    current.lastIndexOf('/') > 0;
    current = current.slice(0, current.lastIndexOf('/'))
  )
    candidates.push(current);
  if (!candidates.length) return null;
  const checks = candidates.map((candidate) =>
    resolves(candidate).catch(() => false),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'timeout'>((done) => {
    timer = setTimeout(() => done('timeout'), timeoutMs);
  });
  try {
    // Deepest first: wait for each in order, but never past the deadline.
    for (const [index, check] of checks.entries()) {
      const result = await Promise.race([check, deadline]);
      if (result === 'timeout') return null;
      if (result) return candidates[index];
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type Phase = 'setup' | 'validating' | 'publishing' | 'finalizing' | 'cleanup';
type Result = { status: 'success' | 'failed'; message: string };
type Context = Record<string, unknown>;
type StepKey =
  | 'dependencies'
  | 'export'
  | 'otio'
  | 'mov'
  | 'mp4'
  | 'aquarium'
  | 'finish';
class BatchExportError extends Error {
  constructor(
    readonly sequenceLabel: string,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}
interface Step {
  key: StepKey;
  title: string;
  phase: Phase;
  description: string;
  requiresAquarium?: boolean;
}

function publisherSteps(production?: ProductionOptions): Step[] {
  // Desktop executes rows in tree order within each phase.
  const exports: Step[] = production?.serverOnly
    ? [
        {
          key: 'otio',
          title: 'Export OTIO',
          phase: 'publishing',
          description: 'Export and verify the full timeline.',
        },
        {
          key: 'mov',
          title: 'Export MOV',
          phase: 'publishing',
          description: 'Queue the ProRes masters together and verify this MOV.',
        },
        {
          key: 'mp4',
          title: 'Export MP4',
          phase: 'publishing',
          description:
            'Optional. Encode the verified MOV with FFmpeg and copy the MP4 to the server. See the BUCK5 panel in Premiere for progress.',
        },
      ]
    : [
        {
          key: 'export',
          title: 'Export Medias',
          phase: 'publishing',
          description: production
            ? 'Export and verify full OTIO, queue and verify the ProRes MOV, then encode the MP4 locally and verify the server copy.'
            : 'Export and verify full OTIO, queue the ProRes MOV and wait for Media Encoder to finish.',
        },
      ];
  const steps: Step[] = [
    {
      key: 'dependencies',
      title: 'Check dependencies',
      phase: 'validating',
      description: production?.serverOnly
        ? 'Optional. Scan media and proxy paths for missing or out-of-project files. Export always checks the sequence, preset and output destinations.'
        : 'Check the timeline, export range, native OTIO and Media Encoder support, media and proxy paths, MOV preset and output collisions.',
    },
    ...exports,
    {
      key: 'aquarium',
      title: 'Publish to Aquarium',
      phase: 'finalizing',
      description:
        'Register MOV, MP4 and OTIO as PublishFiles, create the Task Version and attach the MP4 and OTIO.',
      requiresAquarium: true,
    },
    {
      key: 'finish',
      title: 'Report result',
      phase: 'finalizing',
      description: production?.serverOnly
        ? 'Verify MOV, OTIO and any requested MP4 on the server.'
        : 'Summarize local files and, in a production publish, Aquarium records.',
    },
  ];
  return steps.filter(
    (step) =>
      !step.requiresAquarium ||
      (production?.registry && !production.serverOnly),
  );
}
const success = (message: string): Result => ({ status: 'success', message });

/** Everything one sequence's run knows. Never restored from Desktop's context. */
interface RunState {
  saved: boolean;
  names: { video: string; otio: string; preview: string };
  validated: boolean;
  otio: { attempted: boolean; verified: boolean };
  mov: { attempted: boolean; queued: boolean };
  delivered: boolean;
  /** Render outputs confirmed finished on disk. */
  rendered: { mov: number; mp4?: number } | null;
  /** Every PublishFile of this run is registered. */
  registered: boolean;
  /** Latest Desktop choices; reset by every request. */
  flags: RunFlags;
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
  queueBatch: () => Promise<string | null>,
) {
  const { root, host, production } = options;
  const steps = publisherSteps(production);
  const preset = options.masters?.get(input.sequence.id) ?? options.preset;
  const report = (message: string) => options.report(`[${label}] ${message}`);
  const plan: HostExportPlan = {
    ...input,
    project: { ...input.project },
    sequence: { ...input.sequence },
    context: input.context && { ...input.context },
  };
  const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const id = `premiere-${production ? 'export' : 'rehearsal'}:${plan.project.id}:${plan.sequence.id}:${runId}`;
  const state: RunState = {
    saved: false,
    names: { video: '', otio: '', preview: '' },
    validated: false,
    otio: { attempted: false, verified: false },
    mov: { attempted: false, queued: false },
    delivered: false,
    rendered: null,
    registered: false,
    flags: {},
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
  }
  async function checkDependencies() {
    state.validated = false;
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
    const destinations = await destination();
    state.validated = true;
    return success(
      `Timeline, export capabilities and preset checked. ${scan.files.length} media/proxy paths in ${scan.sequences} sequence(s) are under ${absolutePath(root.nativePath)}. ${dependencyCoverage}\n${destinations}`,
    );
  }
  async function destination() {
    if (
      !samePath(folder.nativePath, plan.outputFolder) ||
      !samePath(preset.nativePath, plan.presetPath)
    )
      throw new Error('Preset or output folder changed. Reopen Publisher.');
    if ((await preset.getMetadata()).size <= 0)
      throw new Error('Preset is empty or unavailable.');
    if ((await host.extension(plan)).replace(/^\./, '').toLowerCase() !== 'mov')
      throw new Error('Choose a MOV export preset.');
    if (production && !production.serverOnly) checkReviewDimensions();
    const names = state.names;
    if (!names.video) {
      names.video = plan.outputPath
        ? (plan.outputPath.replace(/\\/g, '/').split('/').pop() ?? '')
        : exportFilename(plan, 'mov', runId);
      if (!names.video || !/\.mov$/i.test(names.video))
        throw new Error('The resolved output path is not a MOV.');
      names.otio = names.video.replace(/\.mov$/i, '.otio');
      if (production) names.preview = names.video.replace(/\.mov$/i, '.mp4');
    }
    const entries = await folder.getEntries();
    const exists = (name: string) => entries.some((file) => file.name === name);

    const check = (attempted: boolean, name: string, kind: string) => {
      if (attempted || !exists(name)) return;
      // Existing versions are immutable, including during a Desktop retry.

      throw new Error(
        `${kind} destination exists: ${path(name)}. Resolve a new version.`,
      );
    };
    check(state.mov.attempted, names.video, 'Video');
    check(state.otio.attempted, names.otio, 'OTIO');
    if (production && !production.serverOnly)
      check(!!state.rendered?.mp4, names.preview, 'MP4');
    open();
    const targets = `MOV: ${path(names.video)}\nOTIO: ${path(names.otio)}`;
    return production
      ? `${targets}\n${production.serverOnly ? 'Optional ' : ''}MP4: ${path(names.preview)}`
      : targets;
  }
  function checkReviewDimensions() {
    if (plan.sequence.width % 2 || plan.sequence.height % 2)
      throw new Error(
        'H.264 4:2:0 requires even source dimensions. The source will not be resized.',
      );
  }
  async function requireAbsent(name: string) {
    if ((await folder.getEntries()).some((file) => file.name === name))
      throw new Error(`Destination exists: ${path(name)}`);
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
  function readyToExport() {
    if (!state.saved)
      throw new Error(
        'Start with Desktop Publish so the source project is saved first.',
      );
    if (
      !state.validated &&
      (!production?.serverOnly ||
        state.results.dependencies?.status === 'failed')
    )
      throw new Error('Run Check dependencies before export.');
  }
  async function checkExportTarget() {
    if (!production?.serverOnly) return checkDependencies();
    await selection();
    await destination();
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
    await checkExportTarget();
    await folder.prepare?.();
    await requireAbsent(state.names.otio);
    open();
    state.otio.attempted = true;
    if (!(await host.otio(plan, path(state.names.otio))))
      throw new Error('Premiere cancelled or rejected OTIO export.');
    await verifyOtio();
    open();
    state.otio.verified = true;
    return success(`Local OTIO verified: ${path(state.names.otio)}`);
  }
  async function submit() {
    const file = state.names.video;
    const job = state.mov;
    if (job.attempted)
      throw new Error(
        `Submission outcome is uncertain. Check Media Encoder for ${path(file)} before publishing again.`,
      );
    if (!state.otio.verified)
      throw new Error(
        'Export and verify OTIO before Media Encoder submission.',
      );
    await verifyOtio();
    await checkExportTarget();
    await requireAbsent(file);
    open();
    job.attempted = true;
    if (!(await host.queue(plan, path(file))))
      throw new Error(
        `Premiere did not confirm MOV submission. Check Media Encoder for ${path(file)} before retrying.`,
      );
    job.queued = true;
    return success(
      `MOV accepted by Media Encoder: ${path(file)}. Rendering is not yet verified.`,
    );
  }

  /** The render outputs this run registers, in order. */
  function outputs(): { kind: RenderOutput; path: string }[] {
    return [
      { kind: 'mov', path: path(state.names.video) },
      { kind: 'mp4', path: path(state.names.preview) },
      { kind: 'otio', path: path(state.names.otio) },
    ];
  }
  function productionContext() {
    if (production?.serverOnly || !production?.registry)
      throw new Error('Aquarium delivery is disabled.');
    const context = plan.context;
    if (!context?.task.id || !context.editGroup.name || !context.edit.name)
      throw new Error(
        'This sequence has no complete Creative, Edit and Task. Assign them in the BUCK5 panel and reopen Publisher.',
      );
    const version = plan.outputVersion;
    if (!version || !Number.isSafeInteger(version) || version < 1)
      throw new Error(
        'No resolved output version. Resolve output paths and reopen Publisher.',
      );
    return { ...production, context, version };
  }
  async function size(name: string) {
    const file = (await folder.getEntries()).find((item) => item.name === name);
    return file ? (await file.getMetadata()).size : null;
  }
  async function verifyOutputs() {
    if (!state.rendered) throw new Error('Wait for the renders first.');
    await verifyOtio();
    if (
      (await size(state.names.video)) !== state.rendered.mov ||
      (state.rendered.mp4 !== undefined &&
        (await size(state.names.preview)) !== state.rendered.mp4)
    )
      throw new Error(
        'Verified media changed or disappeared. Inspect the version before retrying.',
      );
    open();
  }
  async function render() {
    if (state.rendered) {
      await verifyOutputs();
      return success('Render outputs already verified.');
    }
    if (!state.mov.queued)
      throw new Error('The MOV was not submitted to Media Encoder.');
    const master = path(state.names.video);
    const bytes = await waitForRender(
      () => size(state.names.video),
      () =>
        (production?.completed ?? options.completed)?.(canonicalPath(master)) ??
        false,
      {
        ...production?.settle,
        isClosed,
        progress: report,
        label: `MOV ${master}`,
      },
    );
    open();
    await verifyOtio();
    open();
    if (!production || production.serverOnly) {
      state.rendered = { mov: bytes };
      return success(`Verified MOV (${bytes} bytes) and OTIO.`);
    }
    return encodeReview(master, bytes);
  }
  async function encodeReview(master: string, bytes: number) {
    checkReviewDimensions();
    if (!host.review) throw new Error('FFmpeg review encoder unavailable.');
    if ((await size(state.names.preview)) !== null)
      throw new Error('Review already exists. Check the output folder.');
    report(
      'Encoding the MP4 locally with FFmpeg and verifying the server copy.',
    );
    try {
      await host.review(plan, master, isClosed, (event) => {
        if (!isClosed())
          options.progress?.({
            ...event,
            label,
            item: `${id}:mp4`,
            notifyDesktop: !!state.flags.progress,
          });
      });
    } finally {
      options.progress?.(null);
    }
    open();
    const mp4 = await size(state.names.preview);
    if (!mp4 || (await size(state.names.video)) !== bytes)
      throw new Error('Review missing or master changed during encoding.');
    state.rendered = { mov: bytes, mp4 };
    return success(`Verified MOV (${bytes} bytes) and MP4 (${mp4} bytes).`);
  }
  async function register() {
    const { registry, journal, context, version } = productionContext();
    await verifyOutputs();
    const done: string[] = [],
      kept: string[] = [],
      failed: string[] = [];
    for (const file of outputs()) {
      open();
      const key = `publishfile:${context.task.id}:${canonicalPath(file.path)}`;
      if (await journal.get(key)) {
        kept.push(file.kind.toUpperCase());
        continue;
      }
      try {
        const id = await registry.registerFile(
          context,
          { ...file, version },
          state.flags.comment,
        );
        if (!id) throw new Error('Missing PublishFile key.');
        await journal.set(key, id);
        done.push(file.kind.toUpperCase());
      } catch (error) {
        failed.push(
          `${file.kind.toUpperCase()}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const summary = [
      done.length ? `Registered ${done.join(', ')}.` : '',
      kept.length ? `Already registered: ${kept.join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (failed.length)
      throw new Error(
        `${summary || 'Nothing registered.'}\nFailed: ${failed.join('\n')}\nRetry registers only the failed files.`,
      );
    state.registered = true;
    return success(
      `${summary} Task ${context.task.name}, v${String(version).padStart(3, '0')}${state.flags.comment ? ', with comment' : ''}.`,
    );
  }
  async function createVersion() {
    const { registry, journal, context, version } = productionContext();
    if (!state.registered)
      throw new Error('Register the PublishFiles before the Version.');
    const versionJournal = `version:${context.task.id}:${version}`;
    let versionKey = await journal.get(versionJournal);
    if (!versionKey) {
      versionKey = await registry.createVersion(
        context,
        version,
        state.flags.comment ?? '',
      );
      if (!versionKey) throw new Error('Missing Version key.');
      await journal.set(versionJournal, versionKey);
    }
    const uploaded: string[] = [],
      failed: string[] = [];
    for (const file of outputs().filter((item) => item.kind !== 'mov')) {
      open();
      const key = `upload:${versionKey}:${canonicalPath(file.path)}`;
      let mediaKey = await journal.get(key);
      try {
        if (!mediaKey) {
          mediaKey = await registry.upload(versionKey, file.path);
          if (!mediaKey) throw new Error('Missing Media key.');
          await journal.set(key, mediaKey);
          uploaded.push(file.kind.toUpperCase());
        }
        const named = `media-name:${key}`;
        if ((await journal.get(named)) === mediaKey) continue;
        open();
        await registry.ensureMediaName(mediaKey, file.path);
        await journal.set(named, mediaKey);
      } catch (error) {
        const stage = mediaKey ? 'Media naming' : 'upload';
        failed.push(
          `${file.kind.toUpperCase()} ${stage}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (failed.length)
      throw new Error(
        `Version created. ${failed.join('\n')}\nRetry reuses acknowledged uploads and checks pending names.`,
      );
    state.delivered = true;
    return success(
      `Version v${String(version).padStart(3, '0')} on ${context.task.name}${uploaded.length ? `, uploaded ${uploaded.join(', ')}` : ''}.`,
    );
  }

  async function execute(key: StepKey): Promise<Result> {
    switch (key) {
      case 'dependencies':
        return checkDependencies();
      case 'otio':
        readyToExport();
        return otio();
      case 'mov':
      case 'export': {
        const warning = await queueBatch();
        open();
        const verified = await render();
        return success([verified.message, warning].filter(Boolean).join('\n'));
      }
      case 'mp4': {
        readyToExport();
        if (!state.rendered)
          throw new Error('Verify the MOV before creating the MP4.');
        await verifyOutputs();
        if (state.rendered.mp4) return success('MP4 already verified.');
        return encodeReview(path(state.names.video), state.rendered.mov);
      }
      case 'aquarium': {
        if (!state.saved)
          throw new Error('Save the project version before delivery.');
        const files = await register();
        open();
        const version = await createVersion();
        return success([files.message, version.message].join('\n'));
      }
      case 'finish':
        if (!state.rendered)
          throw new Error('Verify the render outputs first.');
        if (production?.serverOnly) {
          readyToExport();
          if (state.results.mp4?.status === 'failed')
            throw new Error('Requested MP4 failed. Retry the export.');
          await verifyOutputs();
          return success(
            `Verified ${state.rendered.mp4 ? 'MOV, MP4 and OTIO' : 'MOV and OTIO (MP4 skipped)'} in ${folder.nativePath}. No Aquarium writes.`,
          );
        }
        if (production && !state.delivered)
          throw new Error(
            'All three PublishFiles and both Version attachments are required.',
          );
        return success(
          production
            ? `Published ${path(state.names.video)} with MP4 and OTIO attached to the Task Version.`
            : 'Verified MOV and OTIO. Aquarium writes skipped.',
        );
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
      previewPath:
        state.names.preview && (!production?.serverOnly || state.rendered?.mp4)
          ? path(state.names.preview)
          : null,
      delivered: state.delivered,
      production: !!production,
      rendered: !!state.rendered,
      registered: state.registered,
      results: { ...state.results },
    };
  }

  async function publish(item: unknown, phase: unknown, flags: RunFlags) {
    let key: StepKey | 'request' = 'request';
    let result: Result;
    let resultLabel = label;
    state.flags = flags;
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
      if (error instanceof BatchExportError) resultLabel = error.sequenceLabel;
      result = {
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      };
    }
    state.results[key] = result;
    options.report(`[${resultLabel}] ${key}: ${result.message}`);
    return {
      result: { ...result, message: `[${resultLabel}] ${result.message}` },
      snapshot: snapshot(),
    };
  }

  /** Desktop flattens groups during execution, so every row carries the label. */
  function items() {
    const mode = production?.serverOnly
      ? 'Server export'
      : production
        ? 'Production publish'
        : 'Local rehearsal';
    const row = (current: Step) => ({
      id: `${id}:${current.key}`,
      title: `${label} — ${current.title}`,
      label: current.requiresAquarium ? 'Aquarium' : mode,
      description: current.description,
      active: true,
      isRoot: false,
      hidden: false,
      locked: !(
        production?.serverOnly &&
        (current.key === 'dependencies' || current.key === 'mp4')
      ),
      phases: [current.phase],
      phaseLabels: {
        [current.phase]:
          current.key === 'mp4'
            ? 'See Premiere for FFmpeg progress'
            : `${label} — ${current.title}`,
      },
      children: [],
    });
    return {
      id,
      title: `${label} — ${plan.sequence.name}${production ? '' : ' · LOCAL REHEARSAL'}`,
      label: production?.serverOnly
        ? mode
        : production
          ? 'Aquarium publish'
          : 'No Aquarium publish',
      description: `Master: ${preset.name}\nTarget: ${plan.outputPath ?? folder.nativePath}\nProject folder for path checks: ${root.nativePath}\nOutput: ${folder.nativePath}\n${dependencyCoverage}`,
      active: true,
      isRoot: true,
      hidden: false,
      locked: true,
      phases: [],
      actions: options.reveal
        ? [{ id: 'reveal', label: 'Open render folder' }]
        : [],
      children: steps.map(row),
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
    folder,
    readyToExport,
    async queueMedia() {
      open();
      if (!production?.serverOnly) report((await otio()).message);
      open();
      report((await submit()).message);
    },
    validateSource: selection,
    workfileContext: () => workfileContext(plan.context),
  };
}

function validateBatch(options: PublisherOptions) {
  const { plans, preset, folder, folders } = options;
  if (!plans.length) throw new Error('Select at least one sequence.');
  const first = plans[0];
  if (options.production) {
    const version = first.outputVersion;
    if (
      !version ||
      !Number.isSafeInteger(version) ||
      version <= (currentWorkfileVersion(first.project.path) ?? 0)
    )
      throw new Error('The batch must advance the Premiere workfile version.');
    const suffix = `_v${String(version).padStart(3, '0')}.mov`;
    if (
      plans.some(
        (plan) =>
          plan.outputVersion !== version || !plan.outputPath?.endsWith(suffix),
      )
    )
      throw new Error(
        'Every output must match the new Premiere workfile version.',
      );
  }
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
      !samePath(
        plan.presetPath,
        (options.masters?.get(plan.sequence.id) ?? preset).nativePath,
      ) ||
      !samePath(
        plan.outputFolder,
        (folders?.get(plan.sequence.id) ?? folder).nativePath,
      )
    )
      throw new Error(
        'Batch sequences must use their assigned MOV presets, shared export range and their assigned output folders.',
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
      queueBatch,
    ),
  );
  const source = runs[0].plan;
  function open() {
    if (session.closed) throw new Error('Publisher closed.');
  }

  // Desktop awaits each row. Submit every validated sequence before the first
  // row waits, so manual and automatic queue starts both see the whole batch.
  async function queueBatch(): Promise<string | null> {
    for (const run of runs) run.readyToExport();
    if (
      options.production?.serverOnly &&
      runs.some((run) => !run.state.otio.verified)
    )
      throw new Error(
        'Complete Export OTIO for every sequence before submitting MOVs.',
      );
    const pending = runs.filter((run) => !run.state.mov.queued);
    const gate =
      options.startQueue && pending.length && host.prepareQueue
        ? await host.prepareQueue(pending.length, isClosed)
        : undefined;
    try {
      for (const run of pending) {
        try {
          await run.queueMedia();
        } catch (error) {
          throw new BatchExportError(run.label, error);
        }
      }
      open();
      if (gate) {
        report('Waiting for Media Encoder to receive the batch…');
        await gate.wait();
        open();
      }
      return await startQueueWhenReady();
    } finally {
      gate?.dispose();
    }
  }

  let queueStart: Promise<string | null> | undefined;
  /** Start AME once per batch. Never start unrelated jobs again on Desktop Retry. */
  async function startQueueWhenReady(): Promise<string | null> {
    if (!options.startQueue || !runs.every((run) => run.state.mov.queued))
      return null;
    // Keep the outcome so repeated Desktop steps never restart the global queue.
    if (queueStart) return queueStart;
    queueStart = (async () => {
      try {
        if (!host.startQueue || !(await host.startQueue(isClosed)))
          throw new Error('Media Encoder did not confirm starting the queue.');
        report('Media Encoder accepted the queue start request.');
        return null;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const warning = `Renders are queued, but the queue was not started (${reason}). Start it in Media Encoder.`;
        report(warning);
        return warning;
      }
    })();
    const warning = await queueStart;
    if (warning && options.production?.serverOnly)
      throw new Error(
        `${warning} Then click Retry to verify the existing jobs.`,
      );
    return warning;
  }

  const production = options.production;
  const target =
    production && source.outputVersion
      ? workfilePathAtVersion(source.project.path, source.outputVersion)
      : undefined;
  // Desktop requests save_file again on Retry. Never advance an acknowledged
  // batch twice or start another Save As after an uncertain result.
  let savedProject: WorkProject | undefined;
  let saveAttempted = false;
  async function saveBatch() {
    if (!production) return host.save(source);
    if (savedProject) return;
    if (saveAttempted)
      throw new Error(
        'Workfile save was not confirmed. Inspect the project and reopen Publisher.',
      );
    const version = source.outputVersion;
    if (!version || !target) throw new Error('Missing batch version.');
    saveAttempted = true;
    const saved = await production.versionUp(
      { ...source.project },
      version,
      isClosed,
    );
    open();
    if (!saved.id || !samePath(saved.path, target))
      throw new Error(
        `Premiere did not activate the expected project: ${target}.`,
      );
    const current = await host.inspect();
    for (const run of runs)
      validateHostPlan({ ...run.plan, project: saved }, current);
    for (const run of runs) run.plan.project = { ...saved };
    savedProject = saved;
    fullPath = resolveFullPath(saved.path);
  }

  session.handle('configuration', () => ({
    title: production
      ? `Premiere ${production.serverOnly ? 'server export' : 'publish'} · ${runs.length} sequence(s) · Panel v${panelVersion}`
      : `Premiere rehearsal · ${runs.length} sequence(s) · local files only`,
    description:
      target && production?.serverOnly
        ? `Save ${target.split('/').pop()} and export OTIO and MOV to the server. Uncheck Export MP4 to skip the review per sequence. No Aquarium writes.${options.startQueue ? ' Starts the entire Media Encoder queue.' : ''}`
        : target
          ? `Publish saves ${target.split('/').pop()} first. Every render and Aquarium Task Version uses v${String(source.outputVersion).padStart(3, '0')}. The MP4 and OTIO attach to each Version.`
          : 'Rehearsal saves the project, exports full OTIO and queues one ProRes MOV per sequence in Media Encoder. No Aquarium records are created.',
    // PublishFiles have no thumbnail field in the API schema.
    features: { comments: !!production?.registry, thumbnails: false },
  }));
  // Start resolving now: Desktop asks for context right after the room is ready.
  async function resolveFullPath(sourcePath: string) {
    if (!options.templateResolves) return sourcePath;
    const path = await hostFullPath(sourcePath, options.templateResolves);
    if (!path)
      report(
        `No BUCK5 template matches ${sourcePath} or its folders. Desktop will not load publish items until the project is saved under a templated BUCK5 path.`,
      );
    return path ?? sourcePath;
  }
  let fullPath = resolveFullPath(source.project.path);
  session.handle('context', async () => {
    const context = {
      host: 'premierepro',
      // Desktop resolves this to load publish items; the .prproj stays in source_path.
      full_path: await fullPath,
      source_path: source.project.path,
      workfileContext: runs[0].workfileContext(),
      project: source.context?.project.name ?? '',
      project_id: source.context?.project.id ?? '',
      rehearsal: !production,
    };
    console.info(
      '[BUCK5 Publisher] context_response',
      JSON.stringify(context, null, 2),
    );
    return context;
  });
  session.handle('is_saved', () => ({ value: false }));
  session.handle('has_filename', async () => {
    try {
      open();
      for (const run of runs) validateHostPlan(run.plan, await host.inspect());
      return { value: true };
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
      return { value: false };
    }
  });
  session.handle('save_file', async () => {
    try {
      await publisherOperation(async () => {
        open();
        for (const run of runs) {
          run.state.saved = false;
          if (production?.serverOnly) {
            // Disabled rows are omitted from the next Desktop attempt.
            run.state.validated = false;
            delete run.state.results.dependencies;
          }
        }
        for (const run of runs) await run.validateSource();
        await saveBatch();
        for (const run of runs) await run.validateSource();
        open();
        for (const run of runs) run.state.saved = true;
      });
      report(
        `Saved project for ${runs.length} sequence(s): ${source.project.path}`,
      );
      return { value: true };
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
      return { value: false };
    }
  });
  session.handle('publish_items', () => {
    open();
    const roots = runs.map((run) => run.items());
    if (!production?.serverOnly || roots.length === 1) return { value: roots };
    // Desktop flattens each phase depth first. Put every OTIO ahead of any
    // MOV so all required timelines exist before launching a single AME batch.
    const timelines = roots.map((root) => {
      const index = root.children.findIndex(
        (child) => child.id === `${root.id}:otio`,
      );
      if (index < 0) throw new Error('Missing OTIO step.');
      return root.children.splice(index, 1)[0];
    });
    return {
      value: [
        {
          id: `timelines:${roots[0].id}`,
          title: 'Batch timelines',
          label: 'Server export',
          description:
            'Export all timelines before queuing the ProRes masters.',
          active: true,
          isRoot: true,
          hidden: false,
          locked: true,
          phases: [],
          actions: [],
          children: timelines,
        },
        ...roots,
      ],
    };
  });
  session.handle('run_action', async (payload) => {
    const request = payload as { item?: unknown; action?: unknown } | null;
    const run = runs.find((item) => item.id === request?.item);
    try {
      if (!run || request?.action !== 'reveal' || !options.reveal)
        throw new Error('Unknown Publisher action.');
      await options.reveal(run.folder.nativePath);
      return { value: true };
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
      return { value: false };
    }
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
        runFlags(context),
      );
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
        result,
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
