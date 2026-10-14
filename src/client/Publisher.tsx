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
import { canonicalPath } from '../paths';
import { previewPresetName } from '../publisher/aquarium';
import {
  changeEdit,
  resolveMappingContext,
  restoreSequenceMapping,
  type SequenceAssignment,
  versionFromName,
} from '../publisher/assignments';
import { contextApi } from '../publisher/context';
import { type RenderOutput, resolveRenderOutput } from '../publisher/output';
import { attachPublisher } from '../publisher/publisher';
import { rehearsalBlockers } from '../publisher/readiness';
import type { RenderCompletion } from '../publisher/render-events';
import type {
  EditContext,
  ExportFolder,
  ExportRange,
  HostExportPlan,
  PickedFile,
  PublisherEdit,
  SourceProject,
} from '../publisher/types';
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
    const versionsByTask = new Map<string, number[]>();
    const outputs = new Map<
      string,
      { context: EditContext; output: RenderOutput }
    >();
    const paths = new Set<string>();
    for (const id of selectedIds()) {
      const row = assignments()[id];
      const name = source()?.sequences.find((s) => s.id === id)?.name ?? id;
      let stage = 'Validate sequence mapping';
      try {
        const selected = resolveMappingContext(production, edits(), {
          editId: row?.editId,
          taskId: row?.taskId,
        });
        const task = selected.task;
        const value = row.version.trim();
        if (value && (!/^\d+$/.test(value) || Number(value) < 1))
          throw new Error(
            'Version must be a positive integer or blank for Auto.',
          );
        let versions = versionsByTask.get(task.id);
        if (!versions) {
          stage = 'Check Aquarium versions';
          versions = await contextApi.versions(client(), task.id);
          versionsByTask.set(task.id, versions);
        }
        stage = 'Resolve render destination';
        const output = await resolveRenderOutput(
          publisherFiles,
          selected,
          'mov',
          value ? Number(value) : undefined,
          versions,
          false,
        );
        const path = canonicalPath(output.path);
        if (paths.has(path))
          throw new Error(
            'Another selected sequence targets this same file. Choose a different Edit, Task or version.',
          );
        paths.add(path);
        outputs.set(id, { context: selected, output });
        setAssignmentResults((current) => ({
          ...current,
          [id]: `v${String(output.version).padStart(3, '0')} — ${output.path}`,
        }));
      } catch (error) {
        const message = `${stage}: ${errorMessage(error)}`;
        console.error(
          '[BUCK5 Publisher] Destination check failed',
          JSON.stringify(
            {
              sequenceId: id,
              sequenceName: name,
              projectKey: production.id,
              editKey: row?.editId,
              taskKey: row?.taskId,
              stage,
              error: errorMessage(error),
            },
            null,
            2,
          ),
        );
        setAssignmentResults((current) => ({ ...current, [id]: message }));
        throw new Error(`${name}: ${message}`);
      }
    }
    if (materialize)
      for (const item of outputs.values()) {
        item.output.folder = await publisherFiles.resolveFolder(
          item.output.path.slice(0, item.output.path.lastIndexOf('/')),
        );
      }
    return outputs;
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
      const rows: Record<string, SequenceAssignment> = {};
      const sequences = project?.sequences ?? [];
      const metadataWarnings: string[] = [];
      // Keep session choices (including unsaved ones) on Refresh; restore saved
      // mappings for newly discovered sequences and when the panel reopens.
      for (const sequence of sequences) {
        const previous = previousRows[sequence.id];
        let stored = {
          editId: previous?.editId || null,
          taskId: previous?.taskId || null,
        };
        if (!previous && project && publisherHost.readAssignment) {
          try {
            stored =
              (await publisherHost.readAssignment(project.id, sequence.id)) ??
              stored;
          } catch (error) {
            console.warn(
              '[BUCK5 Publisher] Metadata read unavailable',
              sequence.id,
              errorMessage(error),
            );
            metadataWarnings.push(`${sequence.name}: ${errorMessage(error)}`);
          }
        }
        const restored = restoreSequenceMapping(editList, stored);
        rows[sequence.id] = {
          sequenceId: sequence.id,
          editId: restored.editId ?? '',
          taskId: restored.taskId ?? '',
          version:
            previous?.version ?? String(versionFromName(sequence.name) ?? ''),
        };
      }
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
          if (!preset())
            setPreset(
              list.find(
                (item) =>
                  item.name.replace(/\.epr$/i, '').toLowerCase() ===
                  'buck_prores422hq',
              ) ?? null,
            );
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
        output = dependencyRoot(),
        root = dependencyRoot();
      if (!project || !validRehearsalSelection() || !file || !output || !root)
        throw new Error(
          'Select sequences, choose a MOV preset and check the project media root.',
        );
      const previewPresets = (await publisherFiles.listPresets()).filter(
        (item) => item.name === previewPresetName,
      );
      if (
        previewPresets.length !== 1 ||
        (await previewPresets[0].getMetadata()).size <= 0
      )
        throw new Error(
          `A readable ${previewPresetName} is required in the shared AME presets folder.`,
        );
      const previewPresetPath = previewPresets[0].nativePath;
      const mapped = await assignedOutputs(true);
      const sequenceFolders = new Map<string, ExportFolder>();
      const values: HostExportPlan[] = ids.map((id) => {
        const selected = project.sequences.find(
          (sequence) => sequence.id === id,
        );
        if (!selected)
          throw new Error('A selected sequence is missing. Refresh Publisher.');
        const assignment = mapped.get(id);
        if (!assignment) throw new Error('Missing sequence assignment.');
        const destination = assignment.output;
        sequenceFolders.set(id, destination?.folder ?? output);
        return {
          project: { id: project.id, name: project.name, path: project.path },
          sequence: { ...selected },
          context: assignment.context,
          previewPresetPath,
          presetPath: file.nativePath,
          outputFolder: (destination?.folder ?? output).nativePath,
          outputPath: destination?.path,
          outputVersion: destination?.version,
          range: range(),
        };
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
            plans: values,
            root,
            folder: output,
            folders: sequenceFolders,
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
          `Rehearsal ready in Desktop for ${values.length} sequence(s). Publish saves once, writes OTIO and queues independent MOV and MP4 exports per sequence; Aquarium uploads are skipped.`,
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
      <div class="field-row">
        <span class="field-label">Range</span>
        {/* biome-ignore lint/a11y/useSemanticElements: Premiere UXP uses flex containers for grouped controls. */}
        <div
          class="action-row range-buttons"
          role="group"
          aria-label="Export range"
        >
          <button
            type="button"
            aria-pressed={range() === 'full'}
            disabled={busy()}
            onClick={() => setRange('full')}
          >
            Full Sequence
          </button>
          <button
            type="button"
            aria-pressed={range() === 'in-out'}
            disabled={busy()}
            onClick={() => setRange('in-out')}
          >
            In and out
          </button>
        </div>
      </div>
      <Show when={range() === 'in-out'}>
        <p class="connection-message">
          MOV and MP4 use each sequence’s In/Out points. OTIO contains the full
          timeline. Refresh the selected sequences after changing In/Out points
          in Premiere.
        </p>
      </Show>
      <label class="field-row">
        <input
          type="checkbox"
          aria-label="Start render queue in Media Encoder"
          checked={startRenderQueue()}
          disabled={busy()}
          onChange={(event) => setStartRenderQueue(event.currentTarget.checked)}
        />
        <span>Start render queue in Media Encoder</span>
      </label>
      <Show when={startRenderQueue()}>
        <p class="connection-message">
          Starts the full AME queue after all selected MOV/MP4 renders are
          submitted, including other waiting jobs. Requires Premiere 26.3 or
          newer.
        </p>
      </Show>

      <label class="field-row">
        <span class="field-label">MOV preset</span>
        <select
          class="field-value"
          aria-label="Publisher encoding preset"
          disabled={busy()}
          onChange={(event) =>
            setPreset(
              presets().find(
                (item) => item.nativePath === event.currentTarget.value,
              ) ?? null,
            )
          }
        >
          <option value="" selected={!preset()}>
            Choose shared preset…
          </option>
          <For each={presets()}>
            {(item) => (
              <option
                value={item.nativePath}
                selected={preset()?.nativePath === item.nativePath}
              >
                {item.name}
              </option>
            )}
          </For>
        </select>
      </label>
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
