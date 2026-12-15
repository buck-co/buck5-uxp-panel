import { publisherFiles } from '@publisher-files';
import { publisherHost } from '@publisher-host';
import { rehearsalHost, reviewEncoder } from '@rehearsal-host';
import { workfileHost } from '@workfile-host';
import { RefreshCcw } from 'lucide';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from 'solid-js';
import type { BridgeSession } from '../connection/bridge';
import type { DesktopConnection } from '../connection/controller';
import { errorMessage } from '../connection/errors';
import type { LaunchContext } from '../connection/launch-context';
import { canonicalPath, pathRelativeTo } from '../paths';
import type { SequenceAssignment } from '../publisher/assignments';
import { contextApi } from '../publisher/context';
import { prepareDelivery } from '../publisher/delivery';
import {
  assertSelection,
  type Master,
  masterFiles,
  masterLabels,
  resolveMasters,
} from '../publisher/masters';
import {
  batchDestinations,
  batchVersion,
  buildPlans,
  buildSequenceRows,
  type Destination,
  resolveDestinations,
} from '../publisher/plan';
import {
  attachPublisher,
  type ExportProgress,
  type ProductionOptions,
} from '../publisher/publisher';
import { rehearsalBlockers } from '../publisher/readiness';
import type { RenderCompletion } from '../publisher/render-events';
import type {
  EditContext,
  ExportFolder,
  ExportRange,
  PickedFile,
  PublisherEdit,
  SourceProject,
} from '../publisher/types';
import { saveWorkfileVersion, workfileMinimum } from '../publisher/version-up';
import ExportSettings, { MasterSwitch } from './ExportSettings';
import { IconButton } from './Icon';
import PanelAction from './PanelAction';
import SequenceAssignments, { type MappingKey } from './SequenceAssignments';
import SetupWindow from './SetupWindow';

export default function Publisher(props: {
  connection: DesktopConnection;
  launchContext: LaunchContext | null;
}) {
  const [source, setSource] = createSignal<SourceProject | null>(null);
  const [edits, setEdits] = createSignal<PublisherEdit[]>([]);
  const [hierarchyReady, setHierarchyReady] = createSignal(false);
  const [context, setContext] = createSignal<Partial<EditContext>>({});
  const [range, setRange] = createSignal<ExportRange>('full');
  const [startRenderQueue, setStartRenderQueue] = createSignal(true);
  const [presets, setPresets] = createSignal<PickedFile[]>([]);

  const [dependencyRoot, setDependencyRoot] = createSignal<ExportFolder | null>(
    null,
  );
  const [busy, setBusy] = createSignal(false),
    [message, setMessage] = createSignal(''),
    [error, setError] = createSignal('');
  const [completedRenders, setCompletedRenders] = createSignal<
    RenderCompletion[]
  >([]);
  const [renderNotice, setRenderNotice] = createSignal('');
  const [metadataNotice, setMetadataNotice] = createSignal('');
  const [selectedIds, setSelectedIds] = createSignal<string[]>([]);
  const [assignments, setAssignments] = createSignal<
    Record<string, SequenceAssignment>
  >({});
  const [editing, setEditing] = createSignal('');
  const [master, setMaster] = createSignal<Master>('hq');
  const [overrides, setOverrides] = createSignal<Record<string, Master>>({});
  const [publishing, setPublishing] = createSignal(false);
  const [progress, setProgress] = createSignal<ExportProgress | null>(null);
  const [candidates, setCandidates] = createSignal(
    new Map<string, Destination>(),
  );
  const [minimum, setMinimum] = createSignal(1);
  const [versionOverride, setVersionOverride] = createSignal<string>();
  function align(rows: Map<string, Destination>, floor: number) {
    const choice = batchVersion(rows, floor, versionOverride());
    const destinations =
      choice.version === undefined
        ? new Map<string, Destination>()
        : batchDestinations(rows, choice.version);
    return { ...choice, destinations };
  }
  const batch = createMemo(() => align(candidates(), minimum()));
  const paths = createMemo(() =>
    Object.fromEntries(
      Array.from(batch().destinations, ([id, d]) => [id, d.output.path]),
    ),
  );
  const [failures, setFailures] = createSignal<Record<string, string>>({});
  const [metadataDirty, setMetadataDirty] = createSignal(false);
  const locked = () => busy() || publishing();
  const active = () => source()?.sequences.find((s) => s.id === editing());
  const effective = (id: string) => overrides()[id] ?? master();
  function changeMaster(value?: Master) {
    const next = { ...overrides() };
    if (value) next[editing()] = value;
    else delete next[editing()];
    setOverrides(next);
  }
  function getSnapshot() {
    return {
      rows: assignments(),
      candidates: candidates(),
      minimum: minimum(),
      versionOverride: versionOverride(),
      failures: failures(),
      master: master(),
      overrides: overrides(),
      range: range(),
      start: startRenderQueue(),
      root: dependencyRoot(),
    };
  }
  let original: ReturnType<typeof getSnapshot> | undefined;
  function setup(id: string) {
    if (!id || editing() || locked() || !hierarchyReady()) return;
    original = getSnapshot();
    setError('');
    setMessage('');
    setEditing(id);
  }
  function cancel() {
    if (!original || busy()) return;
    const saved = original;
    original = undefined;
    setAssignments(saved.rows);
    setCandidates(saved.candidates);
    setMinimum(saved.minimum);
    setVersionOverride(saved.versionOverride);
    setFailures(saved.failures);
    setMaster(saved.master);
    setOverrides(saved.overrides);
    setRange(saved.range);
    setStartRenderQueue(saved.start);
    setDependencyRoot(saved.root);
    setEditing('');
    setError('');
    if (metadataDirty()) {
      setMetadataNotice(
        'The last save was not verified. Reopen Edit mappings and save again.',
      );
      void refresh();
    }
  }
  const collisions = createMemo(() => {
    const seen = new Set<string>();
    const duplicate = new Set<string>();
    for (const path of Object.values(paths())) {
      const key = path.toLowerCase();
      if (seen.has(key)) duplicate.add(key);
      seen.add(key);
    }
    return duplicate;
  });
  function reason(id: string) {
    const row = assignments()[id];
    if (!row?.creativeId) return 'Choose Creative';
    if (!row.editId) return 'Choose Edit';
    if (!row.taskId) return 'Choose Task';
    if (failures()[id]) return failures()[id];
    if (batch().error) return 'Check batch version';
    const path = paths()[id];
    if (!path) return 'Checking destination…';
    if (collisions().has(path.toLowerCase())) return 'Duplicate destination';
    return '';
  }
  const outputLabel = (id: string) =>
    reason(id) || paths()[id]?.split(/[\\/]/).pop();
  const blockedId = createMemo(() => selectedIds().find(reason));
  async function resolve(ids: string[], hierarchy = edits()) {
    const production = context().project;
    if (!production)
      throw new Error('Refresh Editorial data before publishing.');
    return resolveDestinations({
      production,
      edits: hierarchy,
      rows: assignments(),
      ids,
      sequenceName: (id) =>
        source()?.sequences.find((s) => s.id === id)?.name ?? id,
      versions: (taskId) => contextApi.versions(client(), taskId),
      files: publisherFiles,
    });
  }
  async function preview(id: string) {
    const row = assignments()[id];
    const generationAtStart = generation;
    setCandidates((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
    setFailures((prev) => ({ ...prev, [id]: '' }));
    if (!row?.taskId) return;
    const current = () =>
      !disposed &&
      generationAtStart === generation &&
      assignments()[id] === row;
    try {
      const result = await resolve([id]);
      const destination = result.get(id);
      if (current() && destination)
        setCandidates((prev) => new Map(prev).set(id, destination));
    } catch (cause) {
      if (current())
        setFailures((prev) => ({ ...prev, [id]: errorMessage(cause) }));
    }
  }
  function assign(field: MappingKey, value: string) {
    const id = editing();
    const row = assignments()[id];
    const next = { ...row, [field]: value };
    if (field === 'creativeId') next.editId = '';
    if (field !== 'taskId') next.taskId = '';
    setAssignments((rows) => ({ ...rows, [id]: next }));
    void preview(id);
  }
  async function checkSource(project: SourceProject) {
    assertSelection(
      project,
      await publisherHost.inspect({ selectedOnly: true }),
    );
    if (disposed || source() !== project || !hierarchyReady())
      throw new Error('Refresh selected sequences.');
  }
  async function verifyDestinations(
    project: SourceProject,
    reviewedVersion?: number,
  ) {
    await checkSource(project);
    const currentEdits = await contextApi.edits(
      client(),
      contextApi.launchProject(props.launchContext).id,
    );
    const rows = await resolve(selectedIds(), currentEdits);
    const floor = await workfileMinimum(project.path, publisherFiles);
    await checkSource(project);
    const { destinations, error, version } = align(rows, floor);
    const changed = Array.from(destinations).some(
      ([id, destination]) => paths()[id] !== destination.output.path,
    );
    // A higher manual choice can stay valid even when Auto has advanced.
    setCandidates(rows);
    setMinimum(floor);
    setEdits(currentEdits);
    if (error) throw new Error(error);
    if (
      changed ||
      (reviewedVersion !== undefined && reviewedVersion !== version)
    )
      throw new Error(
        'A destination changed. Review the updated filenames before continuing.',
      );
    return destinations;
  }
  async function verifyMetadata(project: SourceProject) {
    for (const id of selectedIds()) {
      const data = await publisherHost.readAssignment?.(project.id, id);
      const row = assignments()[id];
      if (
        !data ||
        data.creativeId !== row.creativeId ||
        data.editId !== row.editId ||
        data.taskId !== row.taskId
      )
        throw new Error(
          'Sequence metadata changed or could not be verified. Refresh selected sequences.',
        );
    }
  }
  function saveMappings() {
    if (locked() || blockedId()) return;
    void run(async () => {
      const project = source();
      if (!project?.path || !publisherHost.saveAssignments)
        throw new Error('Save the Premiere project before mapping sequences.');
      await verifyDestinations(project);
      const changes = selectedIds().filter(
        (id) => assignments()[id] !== original?.rows[id],
      );
      if (changes.length || metadataDirty()) {
        setMetadataDirty(true);
        const values = changes.map((sequenceId) => {
          const { creativeId, editId, taskId } = assignments()[sequenceId];
          return { sequenceId, assignment: { creativeId, editId, taskId } };
        });
        if (values.length)
          await publisherHost.saveAssignments(
            project.id,
            values,
            () => !disposed && source() === project && hierarchyReady(),
          );
        await checkSource(project);
        await workfileHost.save(project);
      }
      await verifyMetadata(project);
      await checkSource(project);
      setMetadataDirty(false);
      setMetadataNotice('');
      setEditing('');
      original = undefined;
    });
  }
  function presetIssue() {
    try {
      resolveMasters(selectedIds(), master(), overrides(), presets());
      return '';
    } catch (error) {
      return errorMessage(error);
    }
  }
  async function addMaster() {
    const file = await publisherFiles.pickPreset();
    if (!file || disposed) return;
    if (!Object.values(masterFiles).includes(file.name))
      throw new Error(
        'Select a BUCK stereo 422 HQ, 4444 or audio-enabled 4444 Alpha preset.',
      );
    setPresets((items) => [
      ...items.filter((item) => item.name !== file.name),
      file,
    ]);
  }

  const validSelection = () =>
    selectedIds().length > 0 &&
    selectedIds().every((id) =>
      source()?.sequences.some((sequence) => sequence.id === id),
    );
  const sessions = new Set<BridgeSession>();
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    for (const session of sessions) session.close();
  });
  const client = () => props.connection.apiClient();
  function productionOptions(): ProductionOptions {
    return {
      serverOnly: true,
      completed: (path) =>
        completedRenders().some(
          (item) => canonicalPath(item.outputPath) === path,
        ),
      async versionUp(project, version, closed) {
        const selected = source();
        if (
          !selected ||
          selected.id !== project.id ||
          selected.path !== project.path
        )
          throw new Error('Premiere project changed. Refresh Publisher.');
        await verifyDestinations(selected, version);
        const saved = await saveWorkfileVersion(
          project,
          version,
          publisherFiles,
          workfileHost,
          closed,
        );
        if (!disposed) setSource({ ...selected, ...saved });
        return saved;
      },
    };
  }
  const report = (text: string) => {
    if (!disposed) setMessage(text);
  };
  let operations: Promise<void> = Promise.resolve();
  let queued = 0;
  let generation = 0;
  const launchKey = () =>
    `${props.launchContext?.projectId ?? ''}:${props.launchContext?.projectName ?? ''}`;
  function run(action: () => Promise<void>) {
    const expectedLaunch = launchKey();
    queued++;
    setBusy(true);
    const result = operations
      .then(async () => {
        if (disposed || launchKey() !== expectedLaunch) return;
        setError('');
        await action();
      })
      .catch((error) => {
        if (disposed) return;
        const message = errorMessage(error);
        // Version errors are already shown beside the editable field.
        if (message !== batch().error) setError(message);
      })
      .finally(() => {
        queued--;
        if (!disposed) setBusy(queued > 0);
      });
    operations = result;
    return result;
  }
  async function refresh() {
    const currentGeneration = ++generation;
    const expectedLaunch = launchKey();
    setHierarchyReady(false);
    await run(async () => {
      const valid = () =>
        !disposed &&
        currentGeneration === generation &&
        launchKey() === expectedLaunch;
      const oldContext = context();
      console.info(
        '[BUCK5 Publisher] Environment',
        JSON.stringify(
          {
            projectKey: props.launchContext?.projectId ?? null,
            projectName: props.launchContext?.projectName ?? null,
            softwareId: props.launchContext?.softwareId ?? null,
            launchApiUrl: props.launchContext?.endpoints?.apiUrl ?? null,
            launchBridgeUrl: props.launchContext?.endpoints?.bridgeUrl ?? null,
            connection: props.connection.diagnostics(),
          },
          null,
          2,
        ),
      );
      const production = contextApi.launchProject(props.launchContext);
      const warnings: string[] = [];
      const [project, editList] = await Promise.all([
        publisherHost.inspect({ selectedOnly: true }),
        contextApi
          .edits(client(), production.id, (message) => {
            warnings.push(message);
            console.warn(message);
          })
          .catch((error) => {
            throw new Error(
              `Editorial data could not be loaded: ${errorMessage(error)}. Refresh to retry.`,
            );
          }),
      ]);
      if (!valid()) return;
      const sameScope =
        project?.path === source()?.path &&
        project?.id === source()?.id &&
        oldContext.project?.id === production.id;

      if (!sameScope) {
        setOverrides({});
        setMetadataDirty(false);
        setRange('full');
        setStartRenderQueue(true);
        setMaster('hq');
      }
      const sequences = project?.sequences ?? [];
      const readAssignment = publisherHost.readAssignment;
      const legacy = new Set<string>();
      const { rows, warnings: metadataWarnings } = await buildSequenceRows(
        sequences,
        editList,
        {},
        project && readAssignment
          ? async (sequenceId) => {
              const stored = await readAssignment(project.id, sequenceId);
              if (stored?.editId && !stored.creativeId) legacy.add(sequenceId);
              return stored;
            }
          : undefined,
      );
      if (project && (await publisherHost.inspect())?.id !== project.id)
        throw new Error('Premiere project changed. Refresh Publisher.');
      if (!valid()) return;
      setMetadataNotice(
        metadataWarnings.length
          ? `Could not restore sequence metadata (${metadataWarnings.join('; ')}). Choose assignments to continue publishing.`
          : '',
      );
      for (const row of Object.values(rows)) row.version = '';
      for (const id of legacy) rows[id].taskId = '';
      const floor = await workfileMinimum(project?.path ?? '', publisherFiles);
      if (!valid()) return;
      setCandidates(new Map());
      setVersionOverride(undefined);
      setMinimum(floor);
      setSource(project);
      setAssignments(rows);
      setFailures({});
      setEdits(editList);
      const selectedEdit = sameScope
        ? editList.find((edit) => edit.id === oldContext.edit?.id)
        : undefined;
      setContext({
        project: production,
        edit: selectedEdit,
        task: selectedEdit?.tasks.find(
          (task) => task.id === oldContext.task?.id,
        ),
      });
      setSelectedIds(sequences.map((sequence) => sequence.id));
      setHierarchyReady(true);
      for (const sequence of sequences) {
        if (!valid()) return;
        await preview(sequence.id);
      }
      report(
        warnings.length
          ? warnings.join(' ')
          : !project
            ? 'Open a Premiere project, then refresh sequences.'
            : !editList.length
              ? 'No Edits are available in this production.'
              : '',
      );
    });
  }
  createEffect(() => {
    // Connection transitions unmount Publisher. Launch changes within a mount
    // invalidate hierarchy, pending writes, and the previous production's root.
    const expectedLaunch = launchKey();
    setDependencyRoot(null);
    void refresh();
    const production = props.launchContext?.projectName;
    if (production) {
      void publisherFiles
        .projectFolder(production)
        .then((folder) => {
          if (!disposed && launchKey() === expectedLaunch)
            setDependencyRoot((current) => current ?? folder);
        })
        .catch(() => {
          if (!disposed && launchKey() === expectedLaunch)
            setError(
              'The production folder is unavailable. Mount the BUCK server or use Choose media root.',
            );
        });
    }
  });
  onMount(() => {
    try {
      const unsubscribe = rehearsalHost.onRenderComplete?.((result) => {
        if (!disposed)
          setCompletedRenders((items) => [
            ...items.filter((item) => item.outputPath !== result.outputPath),
            result,
          ]);
      });
      if (unsubscribe) onCleanup(unsubscribe);
    } catch (error) {
      console.warn(
        '[BUCK5 Publisher] Render listener unavailable',
        errorMessage(error),
      );
      setRenderNotice(
        'Render completion tracking is unavailable. Check Adobe Media Encoder for completion.',
      );
    }

    void publisherFiles
      .listPresets()
      .then((list) => {
        if (!disposed) {
          setPresets(list);
        }
      })
      .catch(() => {
        // The shared folder may be unavailable; the explicit picker remains available.
      });
  });
  const exportReasons = () => {
    const reasons = rehearsalBlockers({
      busy: locked(),
      selection: !!source() && validSelection(),
      preset: !presetIssue(),
      multiple: true,
      destination: true,
      mediaRoot: !!dependencyRoot(),
    });
    if (!hierarchyReady())
      reasons.push('Refresh Editorial data before publishing.');
    if (batch().error) reasons.push(batch().error);
    else if (blockedId()) reasons.push('Review sequence destinations.');
    return reasons;
  };
  async function openPublisher() {
    const reasons = exportReasons();
    if (reasons.length) {
      setError(reasons.join(' '));
      return;
    }
    await run(async () => {
      const project = source(),
        ids = selectedIds(),
        masters = resolveMasters(ids, master(), overrides(), presets()),
        file = masters.get(ids[0]),
        root = dependencyRoot();
      if (!project || !validSelection() || !file || !root)
        throw new Error(
          'Select sequences, choose a MOV preset and check the project media root.',
        );
      const production = productionOptions();
      setCompletedRenders([]);
      for (const item of new Set(masters.values())) {
        if ((await item.getMetadata()).size <= 0)
          throw new Error(`Empty preset: ${item.name}`);
      }
      const launch = contextApi.launchProject(props.launchContext);
      const productionRoot = await publisherFiles.projectFolder(launch.name);
      const relative = pathRelativeTo(project.path, productionRoot.nativePath);
      if (
        !relative ||
        !/^Production\/edits\/work\/[^/]+\/ppro\/[^/]+\.prproj$/i.test(relative)
      ) {
        throw new Error(
          'Save the workfile in the launch project under Production/edits/work/<task>/ppro before exporting.',
        );
      }
      const destinations = await verifyDestinations(project);
      await verifyMetadata(project);
      await checkSource(project);
      prepareDelivery(destinations, publisherFiles, null);
      await checkSource(project);
      const { plans, folders } = buildPlans({
        project,
        ids,
        destinations,
        preset: file,
        masters,
        fallbackFolder: root,
        range: range(),
      });
      const autoStartQueue = startRenderQueue();
      const session = await props.connection
        .launchTool(
          'Publisher',
          (session) => {
            if (disposed) {
              session.close();
              return;
            }
            sessions.add(session);
            setPublishing(true);
            attachPublisher(session, {
              plans,
              root,
              folder: root,
              folders,
              preset: file,
              masters,
              host: {
                ...rehearsalHost,
                // Desktop omits disabled rows. Only an enabled MP4 needs FFmpeg.
                async review(...args) {
                  const encode = await reviewEncoder();
                  await encode(...args);
                },
              },
              progress(event) {
                if (disposed || session.closed) return;
                setProgress(event);
                if (!event?.notifyDesktop) return;
                try {
                  session.send('publish_progress', {
                    item: event.item,
                    message: event.message,
                    percent: event.percent,
                  });
                } catch {
                  // Progress is advisory. Encoding and cancellation use the job ID.
                }
              },
              completed: (path) =>
                completedRenders().some(
                  (item) => canonicalPath(item.outputPath) === path,
                ),
              report,
              startQueue: autoStartQueue,
              production,
              reveal: publisherFiles.reveal,
              templateResolves: (path) =>
                contextApi.templateResolves(client(), path),
            });
          },
          {},
          (reason) => {
            for (const item of sessions) if (item.closed) sessions.delete(item);
            if (disposed) return;
            setProgress(null);
            setPublishing(sessions.size > 0);
            if (reason === 'Desktop tool closed.' && !disposed) void refresh();
            if (reason !== 'Desktop tool closed.' && !disposed)
              setError(reason);
          },
        )
        .catch((error) => {
          for (const session of sessions)
            if (session.closed) sessions.delete(session);
          if (!disposed) setPublishing(sessions.size > 0);
          throw error;
        });
      if (disposed) session.close();
      else if (!session.closed) report('Review and execute in BUCK5 Desktop.');
    });
  }
  const ready = () => !exportReasons().length && !editing() && !metadataDirty();
  function VersionControl() {
    const automatic = () => `v${String(batch().automatic).padStart(3, '0')}`;
    return (
      <Show when={selectedIds().length > 0}>
        <div class="dock-line version-line">
          <label class="queue-choice">
            <input
              type="checkbox"
              aria-label="Override version"
              checked={versionOverride() !== undefined}
              disabled={locked()}
              onChange={(event) =>
                setVersionOverride(
                  event.currentTarget.checked ? automatic() : undefined,
                )
              }
            />{' '}
            Override version
          </label>
          <Show when={versionOverride() !== undefined}>
            <span class="host-label">Auto {automatic()}</span>
          </Show>
          <input
            class="field-value batch-version"
            aria-label="Batch version"
            aria-invalid={!!batch().error}
            value={versionOverride() ?? automatic()}
            disabled={locked() || versionOverride() === undefined}
            onInput={(event) => setVersionOverride(event.currentTarget.value)}
          />
        </div>
        <Show when={batch().error}>
          <p class="needs-mapping" role="alert">
            {batch().error}
          </p>
        </Show>
      </Show>
    );
  }
  return (
    <div class="publisher-dock">
      <div class="dock-line workfile-line">
        <span class="publish-heading">Publish</span>
        <p class="dock-name">{source()?.name ?? 'No Premiere project open'}</p>
        <IconButton
          icon={RefreshCcw}
          label="Refresh selected sequences"
          disabled={locked() || !!editing()}
          onClick={() => void refresh()}
        />
      </div>
      <div class="dock-line selection-line">
        <span>
          {selectedIds().length} selected sequence
          {selectedIds().length === 1 ? '' : 's'}
        </span>
        <PanelAction
          class="mapping-link"
          disabled={
            locked() ||
            !!editing() ||
            !selectedIds().length ||
            !hierarchyReady()
          }
          onClick={() => setup(blockedId() ?? selectedIds()[0])}
        >
          {blockedId() && !batch().error ? 'Set up sequences' : 'Edit mappings'}
        </PanelAction>
      </div>
      <div class="sequence-list">
        <Show when={!selectedIds().length}>
          <p class="dock-notice">
            Select sequences in Premiere’s Project panel, then refresh.
          </p>
        </Show>
        <For each={source()?.sequences}>
          {(seq, i) => (
            <PanelAction
              class={i() % 2 ? 'sequence-entry' : 'sequence-entry alternate'}
              label={`Edit mapping for ${seq.name}`}
              disabled={locked() || !!editing() || !hierarchyReady()}
              onClick={() => setup(seq.id)}
            >
              <div class="sequence-line">
                <span class="row-key">Sequence</span>
                <div class="row-value">
                  <p class="sequence-name">{seq.name}</p>
                </div>
                <span class="sequence-codec">
                  ProRes {masterLabels[effective(seq.id)]}
                </span>
              </div>
              <div class="sequence-line output-line">
                <span class="row-key">Output</span>
                <div class="row-value">
                  <p
                    class={
                      reason(seq.id)
                        ? 'output-name needs-mapping'
                        : 'output-name'
                    }
                  >
                    {outputLabel(seq.id)}
                  </p>
                </div>
              </div>
            </PanelAction>
          )}
        </For>
      </div>
      <div class="dock-footer">
        <Show when={!editing()}>
          <VersionControl />
        </Show>
        <div class="dock-line">
          <span class={ready() ? 'check-ok' : 'needs-mapping'}>
            {publishing()
              ? 'In Desktop'
              : busy()
                ? 'Checking…'
                : ready()
                  ? '●  Ready for review'
                  : batch().error
                    ? 'Check batch version'
                    : blockedId()
                      ? 'Mapping required'
                      : metadataDirty()
                        ? 'Save mappings again'
                        : presetIssue()
                          ? 'Preset required'
                          : !dependencyRoot()
                            ? 'Media root required'
                            : 'Refresh selection'}
          </span>
          <span class="host-label">
            {selectedIds().length * 2} required · {selectedIds().length}{' '}
            optional
          </span>
        </div>
        <Show when={progress()}>
          {(update) => (
            <div class="review-progress">
              <p class="dock-name">{update().label}</p>
              <p role="status">{update().message}</p>
              <Show when={update().percent !== undefined}>
                <div
                  class="review-track"
                  role="progressbar"
                  aria-label="FFmpeg encoding"
                  aria-valuenow={update().percent}
                >
                  <div style={{ width: `${update().percent}%` }} />
                </div>
              </Show>
            </div>
          )}
        </Show>
        <div class="dock-feedback">
          <Show when={!editing()}>
            <Show when={metadataNotice()}>
              <p class="connection-message">{metadataNotice()}</p>
            </Show>
            <Show when={renderNotice()}>
              <p class="connection-message">{renderNotice()}</p>
            </Show>
            <Show when={selectedIds().length > 0 && presetIssue()}>
              <div class="dock-line">
                <p class="dock-name needs-mapping">{presetIssue()}</p>
                <PanelAction
                  class="mapping-link"
                  disabled={locked()}
                  onClick={() => void run(addMaster)}
                >
                  Locate preset
                </PanelAction>
              </div>
            </Show>
            <Show when={!dependencyRoot() && !busy()}>
              <PanelAction
                class="mapping-link"
                disabled={locked()}
                onClick={() =>
                  void run(async () => {
                    const folder = await publisherFiles.pickFolder();
                    if (folder && !disposed) setDependencyRoot(folder);
                  })
                }
              >
                Choose media root
              </PanelAction>
            </Show>
            <Show when={message() && !progress()}>
              <p class="connection-message" role="status">
                {message()}
              </p>
            </Show>
            <Show when={error()}>
              <p class="error" role="alert">
                {error()}
              </p>
            </Show>
          </Show>
        </div>
        <div class="dock-line">
          <span>Server only{range() === 'in-out' ? ' · In/Out' : ''}</span>
          <span class="host-label">
            {startRenderQueue()
              ? 'Starts entire AME queue'
              : 'Start AME manually'}
          </span>
        </div>
        <PanelAction
          class="button-primary publish-action"
          disabled={!ready()}
          onClick={() => void openPublisher()}
        >
          Export to server
        </PanelAction>
      </div>
      <Show when={active()}>
        {(sequence) => (
          <SetupWindow
            busy={busy()}
            cancel={cancel}
            failed={(cause) =>
              setError(`Could not open Edit mappings. ${errorMessage(cause)}`)
            }
          >
            <div class="setup-content">
              <div class="setup-header">
                <div class="dock-line">
                  <p class="dock-name">{source()?.name}</p>
                  <span class="host-label">
                    {selectedIds().length} selected
                  </span>
                </div>
                <div class="dock-line">
                  <span>Batch ProRes</span>
                  <MasterSwitch
                    label="Batch"
                    value={master()}
                    change={setMaster}
                    disabled={busy()}
                  />
                  <ExportSettings
                    busy={busy()}
                    range={range()}
                    setRange={setRange}
                  />
                </div>
              </div>
              <div class="setup-main">
                <div class="setup-sequences">
                  <For each={source()?.sequences}>
                    {(seq) => (
                      <PanelAction
                        class="mapping-choice"
                        label={`Set up ${seq.name}`}
                        disabled={busy()}
                        pressed={editing() === seq.id}
                        onClick={() => setEditing(seq.id)}
                      >
                        <p class="choice-name">{seq.name}</p>
                        <p
                          class={
                            reason(seq.id) ? 'needs-mapping' : 'choice-master'
                          }
                        >
                          {reason(seq.id) ||
                            `ProRes ${masterLabels[effective(seq.id)]}`}
                        </p>
                      </PanelAction>
                    )}
                  </For>
                </div>
                <div class="setup-detail">
                  <div class="dock-line">
                    <p class="sequence-name">{sequence().name}</p>
                    <span>
                      {sequence().width} × {sequence().height}
                    </span>
                  </div>
                  <SequenceAssignments
                    sequence={sequence()}
                    row={assignments()[editing()]}
                    edits={edits()}
                    disabled={busy()}
                    change={assign}
                  />
                  <MasterSwitch
                    label="Sequence"
                    value={effective(editing())}
                    inherited={!overrides()[editing()]}
                    change={changeMaster}
                    reset={() => changeMaster()}
                    disabled={busy()}
                  />
                  <div class="destination">
                    <span class="destination-label">Output filename</span>
                    <p class="output-name">{outputLabel(editing())}</p>
                    <Show when={!reason(editing())}>
                      <span class="destination-label">Server folder</span>
                      <p class="server-directory">
                        {paths()[editing()]?.replace(/[^/\\]+$/, '')}
                      </p>
                    </Show>
                  </div>
                  <Show when={presetIssue()}>
                    <p class="needs-mapping">
                      {presetIssue()} · Save mappings, then locate the file in
                      the dock.
                    </p>
                  </Show>
                </div>
              </div>
              <div class="setup-options">
                <div class="dock-line">
                  <span>Server export · OTIO and MOV · MP4 optional</span>
                  <label class="queue-choice">
                    <input
                      type="checkbox"
                      aria-label="Start render queue in Media Encoder"
                      checked={startRenderQueue()}
                      disabled={busy()}
                      onChange={(event) =>
                        setStartRenderQueue(event.currentTarget.checked)
                      }
                    />{' '}
                    Start Media Encoder queue
                  </label>
                </div>
                <VersionControl />
                <Show when={startRenderQueue()}>
                  <p class="needs-mapping">
                    Starts the entire AME queue, including other waiting jobs.
                  </p>
                </Show>
                <p class="connection-message">
                  Desktop Publisher saves a new project version and exports to
                  the mapped server folders. No Aquarium records or uploads.
                </p>
              </div>
              <Show when={error()}>
                <p class="error" role="alert">
                  {error()}
                </p>
              </Show>
            </div>
            <div class="setup-footer">
              <span class="dock-name">
                Saving mappings also saves pending project edits.
              </span>
              <PanelAction disabled={busy()} onClick={cancel}>
                Cancel
              </PanelAction>
              <PanelAction
                class="button-primary"
                disabled={busy() || !!blockedId()}
                onClick={saveMappings}
              >
                Save mappings
              </PanelAction>
            </div>
          </SetupWindow>
        )}
      </Show>
    </div>
  );
}
