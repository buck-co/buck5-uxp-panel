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

export interface RehearsalHost extends PublisherHost {
  startQueue?(): Promise<boolean>;
  onRenderComplete?(listener: (result: RenderCompletion) => void): () => void;
  capabilities(): Promise<{ otio: boolean; ame: boolean }>;
  dependencies(plan: HostExportPlan): Promise<DependencyScan>;
  save(plan: HostExportPlan): Promise<void>;
  otio(plan: HostExportPlan, path: string): Promise<boolean>;
  queue(plan: HostExportPlan, path: string): Promise<boolean>;
}
type Phase = 'setup' | 'validating' | 'publishing' | 'finalizing' | 'cleanup';
type Result = { status: 'success' | 'failed' | 'skipped'; message: string };
const steps: {
  key: string;
  title: string;
  phase: Phase;
  description: string;
}[] = [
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
    title: 'Create Aquarium Version — skipped in rehearsal',
    phase: 'publishing',
    description:
      'Pending the Desktop Edit/Version contract. No Aquarium write.',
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
    title: 'Upload OTIO to Aquarium — skipped in rehearsal',
    phase: 'publishing',
    description: 'Pending the attachment contract. No upload.',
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
  },
  {
    key: 'finish',
    title: 'Report local rehearsal result',
    phase: 'finalizing',
    description:
      'Keep local files. Aquarium registration and upload remain skipped.',
  },
];
const success = (message: string): Result => ({ status: 'success', message });
const skipped = (message: string): Result => ({ status: 'skipped', message });

export function attachRehearsal(
  session: Pick<BridgeSession, 'closed' | 'handle'>,
  input: HostExportPlan,
  root: ExportFolder,
  folder: ExportFolder,
  preset: PickedFile,
  host: RehearsalHost,
  report: (message: string) => void,
) {
  const plan: HostExportPlan = {
    ...input,
    project: { ...input.project },
    sequence: { ...input.sequence },
    context: input.context
      ? {
          project: { ...input.context.project },
          editGroup: { ...input.context.editGroup },
          edit: { ...input.context.edit },
          task: { ...input.context.task },
        }
      : undefined,
  };
  const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const id = `premiere-rehearsal:${plan.project.id}:${plan.sequence.id}:${runId}`;
  const results: Record<string, Result> = {};
  let previewAttempted = false,
    previewQueued = false;
  let previewName = '';
  let saved = false,
    videoName = '',
    otioName = '',
    otioAttempted = false,
    otioVerified = false;
  let queueAttempted = false,
    queued = false;
  let dependenciesPassed = false,
    destinationPassed = false;
  const path = (name: string) =>
    `${folder.nativePath.replace(/[\\/]$/, '')}/${name}`;
  function open() {
    if (session.closed) throw new Error('Publisher rehearsal closed.');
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
    dependenciesPassed = false;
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
    dependenciesPassed = true;
    return success(
      `${scan.files.length} media/proxy paths in ${scan.sequences} sequence(s) are under ${absolutePath(root.nativePath)}. ${dependencyCoverage}`,
    );
  }
  async function destinations() {
    destinationPassed = false;
    await selection();
    if (
      !samePath(folder.nativePath, plan.outputFolder) ||
      !samePath(preset.nativePath, plan.presetPath)
    )
      throw new Error('Preset or output folder changed. Reopen rehearsal.');
    if ((await preset.getMetadata()).size <= 0)
      throw new Error('Preset is empty or unavailable.');
    if ((await host.extension(plan)).replace(/^\./, '').toLowerCase() !== 'mov')
      throw new Error('Choose a MOV export preset for this rehearsal.');
    if (
      plan.previewPresetPath &&
      (await host.extension({ ...plan, presetPath: plan.previewPresetPath }))
        .replace(/^\./, '')
        .toLowerCase() !== 'mp4'
    )
      throw new Error(
        'The preview preset must produce MP4. Keep the MOV preset separate.',
      );
    if (!videoName) {
      videoName = plan.outputPath
        ? (plan.outputPath.replace(/\\/g, '/').split('/').pop() ?? '')
        : exportFilename(plan, 'mov', runId);
      if (!videoName || !/\.mov$/i.test(videoName))
        throw new Error('BUCK5 returned an output path that is not a MOV.');
      otioName = videoName.replace(/\.mov$/, '.otio');
      previewName = videoName.replace(/\.mov$/i, '.mp4');
    }
    const entries = await folder.getEntries();
    if (!queueAttempted && entries.some((file) => file.name === videoName))
      throw new Error(`Video destination exists: ${path(videoName)}`);
    if (!otioAttempted && entries.some((file) => file.name === otioName))
      throw new Error(`OTIO destination exists: ${path(otioName)}`);
    if (
      plan.previewPresetPath &&
      !previewAttempted &&
      entries.some((file) => file.name === previewName)
    )
      throw new Error(`MP4 destination exists: ${path(previewName)}`);
    open();
    destinationPassed = true;
    return success(`MOV: ${path(videoName)}\nOTIO: ${path(otioName)}`);
  }
  async function verifyOtio() {
    const file = (await folder.getEntries()).find(
      (file) => file.name === otioName,
    );
    if (!file || (await file.getMetadata()).size <= 0 || !file.read)
      throw new Error(
        `A readable, nonempty OTIO is required at ${path(otioName)}.`,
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
  async function execute(key: string): Promise<Result> {
    if (key === 'selection') return selection();
    if (key === 'dependencies') return dependencies();
    if (key === 'destination') return destinations();
    if (key === 'register')
      return skipped('Rehearsal: no Aquarium Version created.');
    if (key === 'upload')
      return skipped('Rehearsal: OTIO remains local; no Aquarium upload.');
    if (key === 'uploadPreview')
      return skipped(
        'Preview upload is not implemented: a verified MP4 and Version/media upload contract are required.',
      );
    if (key === 'finish') {
      if (!queued)
        return skipped(
          'Media Encoder submission was not confirmed; no completed video publish is reported.',
        );
      return success(
        `Local test queued: ${path(videoName)}. OTIO: ${path(otioName)}. MP4: ${previewQueued ? `${path(previewName)} queued` : 'not queued'}. Check Media Encoder for completion. Aquarium uploads were skipped.`,
      );
    }
    if (!saved)
      throw new Error(
        'Start the rehearsal with Desktop Publish so the source project is saved first.',
      );
    if (!dependenciesPassed || !destinationPassed)
      throw new Error('Run all validations before export.');
    if (key === 'preview') {
      if (!plan.previewPresetPath)
        return skipped(
          'No MP4 preview preset captured in this session. Reopen Publisher.',
        );
      if (previewQueued)
        return success(
          `MP4 already queued: ${path(previewName)}. No duplicate submitted.`,
        );
      if (previewAttempted)
        throw new Error(
          'MP4 submission outcome is uncertain. Inspect Media Encoder before reopening Publisher; automatic retry is disabled.',
        );
      if (!otioVerified)
        throw new Error('Export and verify OTIO before preview submission.');
      await dependencies();
      await verifyOtio();
      await destinations();
      open();
      previewAttempted = true;
      if (
        !(await host.queue(
          {
            ...plan,
            presetPath: plan.previewPresetPath,
            outputPath: path(previewName),
          },
          path(previewName),
        ))
      )
        throw new Error(
          'Premiere did not confirm MP4 submission. Check Media Encoder before retrying.',
        );
      previewQueued = true;
      return success(
        `MP4 accepted by Media Encoder: ${path(previewName)}. Rendering is not yet verified.`,
      );
    }
    if (key === 'otio') {
      if (otioVerified) {
        await verifyOtio();
        return success(`Existing rehearsal OTIO verified: ${path(otioName)}`);
      }
      if (otioAttempted)
        throw new Error(
          'OTIO export was already attempted. Inspect the test folder and reopen rehearsal; it will not be overwritten automatically.',
        );
      await dependencies();
      await destinations();
      open();
      otioAttempted = true;
      if (!(await host.otio(plan, path(otioName))))
        throw new Error('Premiere cancelled or rejected OTIO export.');
      await verifyOtio();
      open();
      otioVerified = true;
      return success(`Local OTIO verified: ${path(otioName)}`);
    }
    if (key === 'ame') {
      if (queued)
        return success(
          `Already submitted once: ${path(videoName)}. Check Media Encoder; no duplicate was queued.`,
        );
      if (queueAttempted)
        throw new Error(
          `Submission outcome is uncertain. Check Media Encoder for ${path(videoName)} before starting another rehearsal. Automatic retry is disabled.`,
        );
      if (!otioVerified)
        throw new Error(
          'Export and verify OTIO before Media Encoder submission.',
        );
      await dependencies();
      await verifyOtio();
      await destinations();
      open();
      queueAttempted = true;
      if (!(await host.queue(plan, path(videoName))))
        throw new Error(
          `Premiere did not confirm Media Encoder submission. Check its queue for ${path(videoName)} before retrying.`,
        );
      queued = true;
      return success(
        `Media Encoder accepted submission: ${path(videoName)}. Rendering is not yet verified.`,
      );
    }
    throw new Error('Unsupported rehearsal step.');
  }
  session.handle('configuration', () => ({
    title: 'Premiere rehearsal · local files only',
    description:
      'Validate checks media paths. Publish saves the project, exports OTIO, and queues independent MOV and MP4 timeline exports. Aquarium uploads are skipped. MOV/MP4 use the selected range; OTIO contains the full timeline.',
    features: { comments: false, thumbnails: false },
  }));
  session.handle('context', () => ({
    host: 'premierepro',
    full_path: '',
    source_path: plan.project.path,
    workfileContext: plan.context
      ? Object.fromEntries(
          Object.entries(plan.context).map(([key, entity]) => [
            key,
            {
              _key: entity.id,
              type: entity.type,
              data: { name: entity.name },
            },
          ]),
        )
      : {},
    project: plan.context?.project.name ?? '',
    project_id: plan.context?.project.id ?? '',
    rehearsal: true,
  }));
  session.handle('has_filename', async () => {
    open();
    validateHostPlan(plan, await host.inspect());
    return { value: true };
  });
  session.handle('is_saved', () => ({ value: false }));
  session.handle('save_file', async () => {
    try {
      await publisherOperation(async () => {
        await selection();
        await host.save(plan);
        open();
        saved = true;
      });
      report('Rehearsal: Premiere project saved.');
      return { value: true };
    } catch (error) {
      report(String(error));
      return { value: false };
    }
  });
  session.handle('publish_items', () => {
    open();
    const item = (key: string) => {
      const step = steps.find((step) => step.key === key);
      if (!step) throw new Error(`Unknown Publisher step: ${key}`);
      return {
        id: `${id}:${step.key}`,
        title:
          step.key === 'register'
            ? 'Create Aquarium Version'
            : step.key === 'upload'
              ? 'Upload OTIO to Aquarium'
              : step.title,
        label: ['register', 'upload', 'uploadPreview'].includes(key)
          ? 'Pending integration · skipped in rehearsal'
          : 'Local rehearsal',
        description: step.description,
        active: true,
        isRoot: false,
        hidden: false,
        locked: step.phase === 'validating',
        phases: [step.phase],
        children: [],
      };
    };
    return {
      value: [
        {
          id,
          title: `${plan.sequence.name} · LOCAL REHEARSAL`,
          label: 'No Aquarium publish',
          description: `Project folder for path checks: ${root.nativePath}\nTest output: ${folder.nativePath}\n${dependencyCoverage}`,
          active: true,
          isRoot: true,
          hidden: false,
          locked: true,
          phases: [],
          children: [
            ...['selection', 'dependencies', 'destination', 'otio', 'ame'].map(
              item,
            ),
            {
              id: `${id}:aquarium`,
              title: 'Publish to Aquarium',
              label: 'Local MP4 enabled · Aquarium uploads pending',
              description:
                'Preview exports the same timeline independently of MOV completion. Aquarium uploads remain pending; MP4 upload must wait for its own render completion.',
              active: true,
              isRoot: false,
              hidden: false,
              locked: false,
              phases: [],
              children: ['register', 'upload', 'preview', 'uploadPreview'].map(
                item,
              ),
            },
            item('finish'),
          ],
        },
      ],
    };
  });
  session.handle('publish', async (payload) => {
    const request = payload as {
      item?: string;
      phase?: string;
      context?: Record<string, unknown>;
    } | null;
    const context =
      request?.context &&
      typeof request.context === 'object' &&
      !Array.isArray(request.context)
        ? request.context
        : {};
    let key = 'request';
    let result: Result;
    try {
      open();
      const step = steps.find(
        (step) =>
          request?.item === `${id}:${step.key}` && request.phase === step.phase,
      );
      if (!step) throw new Error('Unknown rehearsal item or phase.');
      key = step.key;
      result = await publisherOperation(async () => {
        await pausePublisherStep(() => session.closed);
        return execute(key);
      });
    } catch (error) {
      result = {
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      };
    }
    results[key] = result;
    report(`${key}: ${result.message}`);
    return {
      context: {
        ...context,
        premiereRehearsal: {
          runId,
          mediaRoot: root.nativePath,
          canonicalMediaRoot: absolutePath(root.nativePath),
          sourcePath: plan.project.path,
          videoPath: videoName ? path(videoName) : null,
          otioPath: otioName ? path(otioName) : null,
          queued,
          previewPath: previewName ? path(previewName) : null,
          previewAttempted,
          previewQueued,
          results: { ...results },
        },
      },
      result,
    };
  });
  return {
    id,
    runId,
    validateSource: selection,
    setSaved(value: boolean) {
      saved = value;
    },
  };
}
