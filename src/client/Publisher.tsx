import { publisherFiles } from '@publisher-files';
import { publisherHost } from '@publisher-host';
import { rehearsalHost } from '@rehearsal-host';
import { RefreshCcw } from 'lucide';
import {
  createEffect,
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
import { previewPresetName } from '../publisher/aquarium';
import {
  changeEdit,
  restoreSequenceMapping,
  type SequenceAssignment,
} from '../publisher/assignments';
import { contextApi } from '../publisher/context';
import {
  buildPlans,
  buildSequenceRows,
  defaultPreset,
  findPreviewPreset,
  resolveDestinations,
} from '../publisher/plan';
import { attachPublisher } from '../publisher/publisher';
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
import ExportSettings from './ExportSettings';
import { IconButton } from './Icon';
import SequenceAssignments from './SequenceAssignments';

export default function Publisher(props: {
  connection: DesktopConnection;
  launchContext: LaunchContext | null;
}) {
  const [source, setSource] = createSignal<SourceProject | null>(null);
  const [edits, setEdits] = createSignal<PublisherEdit[]>([]);
  const [hierarchyReady, setHierarchyReady] = createSignal(false);
  const [context, setContext] = createSignal<Partial<EditContext>>({});
  const [range, setRange] = createSignal<ExportRange>('full');
  const [startRenderQueue, setStartRenderQueue] = createSignal(false);
  const [advanced, setAdvanced] = createSignal(false);
  const [preset, setPreset] = createSignal<PickedFile | null>(null);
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
  const assignmentTasks = () =>
    Object.fromEntries(edits().map((edit) => [edit.id, edit.tasks]));
  const [assignmentResults, setAssignmentResults] = createSignal<
    Record<string, string>
  >({});
  async function assign(
    id: string,
    field: 'editId' | 'taskId' | 'version',
    value: string,
  ) {
    const projectId = source()?.id;
    await run(async () => {
      if (source()?.id !== projectId || !hierarchyReady())
        throw new Error('Refresh Editorial data before mapping.');
      const row = assignments()[id];
      if (!row) throw new Error('Sequence is no longer available.');
      const mapping =
        field === 'editId'
          ? changeEdit(value)
          : { editId: row.editId, taskId: value || null };
      if (field !== 'version') {
        const valid = restoreSequenceMapping(edits(), mapping);
        if (
          valid.editId !== (mapping.editId || null) ||
          valid.taskId !== (mapping.taskId || null)
        )
          throw new Error(
            'Select an Edit and Task from the current production.',
          );
      }
      setAssignments((rows) => ({
        ...rows,
        [id]: {
          ...row,
          [field]: value,
          ...(field === 'editId' ? { taskId: '' } : {}),
        },
      }));
      setAssignmentResults({});
      if (field !== 'version') await persistAssignments([id]);
    });
  }
  async function persistAssignments(ids: string[]) {
    const project = source();
    if (!project || !publisherHost.saveAssignments) return;
    const expectedLaunch = launchKey();
    const expectedGeneration = generation;
    const isCurrent = () =>
      !disposed &&
      source()?.id === project.id &&
      launchKey() === expectedLaunch &&
      generation === expectedGeneration;
    try {
      await publisherHost.saveAssignments(
        project.id,
        ids.map((id) => ({
          sequenceId: id,
          assignment: {
            editId: assignments()[id].editId || null,
            taskId: assignments()[id].taskId || null,
          },
        })),
        isCurrent,
      );
      if (isCurrent())
        setMetadataNotice(
          'Sequence mappings updated in Premiere. Save the project to keep them on disk.',
        );
    } catch (error) {
      console.warn(
        '[BUCK5 Publisher] Metadata save unavailable',
        errorMessage(error),
      );
      if (isCurrent())
        setMetadataNotice(
          `Could not save sequence metadata: ${errorMessage(error)}. Current selections can still be published.`,
        );
    }
  }
  async function assignedOutputs(materialize = false) {
    const production = context().project;
    if (!production || !hierarchyReady())
      throw new Error('Refresh Editorial data before publishing.');
    return resolveDestinations({
      production,
      edits: edits(),
      rows: assignments(),
      ids: selectedIds(),
      sequenceName: (id) =>
        source()?.sequences.find((s) => s.id === id)?.name ?? id,
      versions: (taskId) => contextApi.versions(client(), taskId),
      files: publisherFiles,
      materialize,
      onResult: (id, text) =>
        setAssignmentResults((current) => ({ ...current, [id]: text })),
    });
  }
  const rehearsalIds = () => selectedIds();
  const validRehearsalSelection = () =>
    rehearsalIds().length > 0 &&
    rehearsalIds().every((id) =>
      source()?.sequences.some((sequence) => sequence.id === id),
    );
  const sessions = new Set<BridgeSession>();
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    for (const session of sessions) session.close();
  });
  const client = () => props.connection.apiClient();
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
        if (!disposed) setError(errorMessage(error));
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
        project?.id === source()?.id &&
        oldContext.project?.id === production.id;
      const previousRows = sameScope ? assignments() : {};
      const sequences = project?.sequences ?? [];
      const readAssignment = publisherHost.readAssignment;
      const { rows, warnings: metadataWarnings } = await buildSequenceRows(
        sequences,
        editList,
        previousRows,
        project && readAssignment
          ? (sequenceId) => readAssignment(project.id, sequenceId)
          : undefined,
      );
      if (project && (await publisherHost.inspect())?.id !== project.id)
        throw new Error('Premiere project changed. Refresh Publisher.');
      if (!valid()) return;
      setMetadataNotice(
        metadataWarnings.length
          ? `Could not restore sequence metadata (${metadataWarnings.join('; ')}). Choose assignments to continue publishing.`
          : sameScope
            ? metadataNotice()
            : '',
      );
      setSource(project);
      setAssignments(rows);
      setAssignmentResults({});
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
      report(
        warnings.length
          ? warnings.join(' ')
          : !project
            ? 'Open a Premiere project, then refresh sequences.'
            : !editList.length
              ? 'No Edits are available in this production.'
              : 'Editorial data loaded. Review the Edit and Task for each sequence.',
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
          if (!preset()) setPreset(defaultPreset(list));
        }
      })
      .catch(() => {
        // The shared folder may be unavailable; the explicit picker remains available.
      });
  });
  const rehearsalReasons = () => {
    const reasons = rehearsalBlockers({
      busy: busy(),
      selection: !!source() && validRehearsalSelection(),
      preset: !!preset(),
      multiple: true,
      destination: true,
      mediaRoot: !!dependencyRoot(),
    });
    if (!hierarchyReady())
      reasons.push('Refresh Editorial data before publishing.');
    if (
      selectedIds().some(
        (id) => !assignments()[id]?.editId || !assignments()[id]?.taskId,
      )
    )
      reasons.push('Select an Edit and Task for each sequence.');
    return reasons;
  };
  async function rehearsal() {
    const reasons = rehearsalReasons();
    if (reasons.length) {
      setError(reasons.join(' '));
      return;
    }
    await run(async () => {
      const project = source(),
        ids = rehearsalIds(),
        file = preset(),
        root = dependencyRoot();
      if (!project || !validRehearsalSelection() || !file || !root)
        throw new Error(
          'Select sequences, choose a MOV preset and check the project media root.',
        );
      const previewPresetPath = await findPreviewPreset(publisherFiles);
      const destinations = await assignedOutputs(true);
      const { plans, folders } = buildPlans({
        project,
        ids,
        destinations,
        preset: file,
        previewPresetPath,
        fallbackFolder: root,
        range: range(),
      });
      const autoStartQueue = startRenderQueue();
      const session = await props.connection.launchTool(
        'Publisher',
        (session) => {
          if (disposed) {
            session.close();
            return;
          }
          sessions.add(session);
          attachPublisher(session, {
            plans,
            root,
            folder: root,
            folders,
            preset: file,
            host: rehearsalHost,
            report,
            startQueue: autoStartQueue,
          });
        },
        {},
        (reason) => {
          for (const item of sessions) if (item.closed) sessions.delete(item);
          if (reason !== 'Desktop tool closed.' && !disposed) setError(reason);
        },
      );
      if (disposed) session.close();
      else
        report(
          `Rehearsal ready in Desktop for ${plans.length} sequence(s). Publish saves once, writes OTIO and queues independent MOV and MP4 exports per sequence; Aquarium uploads are skipped.`,
        );
    });
  }
  return (
    <div class="workfiles">
      <div class="card-heading">
        {props.launchContext?.projectName ?? 'Launch Premiere from BUCK5'}
      </div>
      <div class="title-row">
        <p class="connection-message">
          {source()?.name ?? 'No Premiere project open'}
        </p>
        <IconButton
          icon={RefreshCcw}
          label="Refresh selected sequences"
          disabled={busy()}
          onClick={() => void refresh()}
        />
      </div>
      <p class="connection-message">
        {selectedIds().length} sequence(s) selected. Each gets its own MOV, MP4
        and OTIO.
      </p>
      <Show when={!selectedIds().length}>
        <p class="connection-message">
          Select sequences in Premiere’s Project panel, then click the refresh
          button above.
        </p>
      </Show>
      <SequenceAssignments
        sequences={selectedIds().flatMap(
          (id) => source()?.sequences.filter((s) => s.id === id) ?? [],
        )}
        edits={edits()}
        tasks={assignmentTasks()}
        rows={assignments()}
        results={assignmentResults()}
        disabled={busy() || !hierarchyReady()}
        change={(id, field, value) => void assign(id, field, value)}
      />
      <Show when={metadataNotice()}>
        <p class="connection-message">{metadataNotice()}</p>
      </Show>

      <Show when={renderNotice()}>
        <p class="connection-message">{renderNotice()}</p>
      </Show>
      <For
        each={completedRenders().filter(
          (item) => item.projectId === source()?.id,
        )}
      >
        {(item) => (
          <p class="connection-message">
            Render complete — {item.sequenceName}: {item.outputPath}
          </p>
        )}
      </For>
      <div class="card-heading">Premiere rehearsal</div>
      <p class="connection-message">
        Local rehearsal · Aquarium uploads disabled
      </p>
      <ExportSettings
        busy={busy()}
        range={range()}
        setRange={setRange}
        startQueue={startRenderQueue()}
        setStartQueue={setStartRenderQueue}
        preset={preset()}
        presets={presets()}
        setPreset={setPreset}
      />
      <div class="action-row">
        <button
          type="button"
          disabled={rehearsalReasons().length > 0}
          onClick={() => void rehearsal()}
        >
          Rehearse in Desktop
        </button>
        <button
          type="button"
          aria-expanded={advanced()}
          onClick={() => setAdvanced(!advanced())}
        >
          Advanced export settings
        </button>
      </div>
      <Show when={advanced() || !dependencyRoot()}>
        <p class="connection-message">
          Media root:{' '}
          {dependencyRoot()?.nativePath ??
            'Unavailable — choose the project media folder'}
        </p>
        <div class="action-row">
          <button
            type="button"
            disabled={busy()}
            onClick={() =>
              void run(async () => {
                const value = await publisherFiles.pickFolder();
                if (!disposed && value) setDependencyRoot(value);
              })
            }
          >
            Choose media root
          </button>
        </div>
      </Show>
      <Show when={advanced()}>
        <p class="connection-message">MP4 preview: {previewPresetName}</p>
        <div class="action-row">
          <button
            type="button"
            disabled={busy()}
            onClick={() =>
              void run(async () => {
                const value = await publisherFiles.pickPreset();
                if (!disposed && value) {
                  setPresets((items) =>
                    items.some((item) => item.nativePath === value.nativePath)
                      ? items
                      : [...items, value],
                  );
                  setPreset(value);
                }
              })
            }
          >
            Browse MOV preset
          </button>
        </div>
      </Show>
      <Show when={rehearsalReasons().length > 0}>
        <p class="connection-message" role="status">
          Rehearsal unavailable: {rehearsalReasons().join(' ')}
        </p>
      </Show>
      <Show when={message()}>
        <p class="connection-message" role="status">
          {message()}
        </p>
      </Show>
      <Show when={error()}>
        <p class="error" role="alert">
          {error()}
        </p>
      </Show>
    </div>
  );
}
