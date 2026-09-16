import { publisherFiles } from '@publisher-files';
import { publisherHost } from '@publisher-host';
import { rehearsalHost } from '@rehearsal-host';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { BridgeSession } from '../connection/bridge';
import type { DesktopConnection } from '../connection/controller';
import type { LaunchContext } from '../connection/launch-context';
import { canonicalPath } from '../paths';
import { previewPresetName } from '../publisher/aquarium';
import {
  type SequenceAssignment,
  versionFromName,
} from '../publisher/assignments';
import { attachRehearsalBatch } from '../publisher/batch';
import { contextApi } from '../publisher/context';
import { attachPublisher } from '../publisher/driver';
import { testExport } from '../publisher/exporter';
import { rangeInfo, validatePlan } from '../publisher/model';
import { type RenderOutput, resolveRenderOutput } from '../publisher/output';
import { rehearsalBlockers } from '../publisher/readiness';
import type {
  EditContext,
  Entity,
  ExportFolder,
  ExportPlan,
  ExportRange,
  HostExportPlan,
  PickedFile,
  SourceProject,
} from '../publisher/types';
import SequenceAssignments from './SequenceAssignments';
import SequenceSelection from './SequenceSelection';

function Choice(props: {
  label: string;
  items: Entity[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label class="field-row">
      <span class="field-label">{props.label}</span>
      <select
        class="field-value"
        aria-label={`Publisher ${props.label}`}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.currentTarget.value)}
      >
        <option value="" selected={!props.value}>
          Choose…
        </option>
        <For each={props.items}>
          {(item) => (
            <option value={item.id} selected={item.id === props.value}>
              {item.name}
            </option>
          )}
        </For>
      </select>
    </label>
  );
}
export default function Publisher(props: {
  connection: DesktopConnection;
  launchContext: LaunchContext | null;
}) {
  const [source, setSource] = createSignal<SourceProject | null>(null),
    [sequenceId, setSequenceId] = createSignal('');
  const [edits, setEdits] = createSignal<Entity[]>([]),
    [tasks, setTasks] = createSignal<Entity[]>([]);
  const [context, setContext] = createSignal<Partial<EditContext>>({}),
    [range, setRange] = createSignal<ExportRange>('full');
  const [preset, setPreset] = createSignal<PickedFile | null>(null),
    [folder, setFolder] = createSignal<ExportFolder | null>(null);
  const [presets, setPresets] = createSignal<PickedFile[]>([]);
  const [renderOutput, setRenderOutput] = createSignal<RenderOutput | null>(
    null,
  );
  const [dependencyRoot, setDependencyRoot] = createSignal<ExportFolder | null>(
    null,
  );
  const [busy, setBusy] = createSignal(false),
    [message, setMessage] = createSignal(''),
    [error, setError] = createSignal('');
  const [multiple, setMultiple] = createSignal(false),
    [selectedIds, setSelectedIds] = createSignal<string[]>([]);
  const [assignments, setAssignments] = createSignal<
    Record<string, SequenceAssignment>
  >({});
  const [assignmentTasks, setAssignmentTasks] = createSignal<
    Record<string, Entity[]>
  >({});
  const [assignmentResults, setAssignmentResults] = createSignal<
    Record<string, string>
  >({});
  function selectSequences(ids: string[]) {
    setSelectedIds(ids);
    setAssignments((rows) => {
      const next = { ...rows };
      for (const id of ids)
        if (!next[id])
          next[id] = {
            sequenceId: id,
            editId: '',
            taskId: '',
            version: String(
              versionFromName(
                source()?.sequences.find((s) => s.id === id)?.name ?? '',
              ) ?? '',
            ),
          };
      return next;
    });
  }
  async function assign(
    id: string,
    field: 'editId' | 'taskId' | 'version',
    value: string,
  ) {
    await run(async () => {
      setAssignments((rows) => ({
        ...rows,
        [id]: {
          ...rows[id],
          [field]: value,
          ...(field === 'editId' ? { taskId: '' } : {}),
        },
      }));
      setAssignmentResults({});
      if (field === 'editId' && value) {
        const list = await contextApi.tasks(client(), value);
        setAssignmentTasks((current) => ({ ...current, [value]: list }));
      }
    });
  }
  async function assignedOutputs(materialize = false) {
    const production = context().project;
    if (!production) throw new Error('Choose a production first.');
    const outputs = new Map<
      string,
      { context: EditContext; output: RenderOutput }
    >();
    const paths = new Set<string>();
    for (const id of selectedIds()) {
      const row = assignments()[id];
      const name = source()?.sequences.find((s) => s.id === id)?.name ?? id;
      try {
        const edit = edits().find((e) => e.id === row?.editId);
        if (!edit) throw new Error('Choose an Edit.');
        const list = await contextApi.tasks(client(), edit.id);
        const task = list.find((t) => t.id === row?.taskId);
        if (!task) throw new Error('Choose a Task belonging to this Edit.');
        const value = row.version.trim();
        if (value && (!/^\d+$/.test(value) || Number(value) < 1))
          throw new Error(
            'Version must be a positive integer or blank for Auto.',
          );
        const selected = await contextApi.validate(client(), {
          project: production,
          edit,
          task,
        });
        const versions = await contextApi.versions(client(), task.id);
        const output = await resolveRenderOutput(
          client(),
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
        const message = error instanceof Error ? error.message : String(error);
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
  const rehearsalIds = () =>
    multiple() ? selectedIds() : sequenceId() ? [sequenceId()] : [];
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
  async function run(action: () => Promise<void>) {
    if (busy()) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      if (!disposed)
        setError(
          e instanceof Error
            ? e.message
            : 'BUCK5 could not complete this request. Check Desktop and refresh.',
        );
    } finally {
      if (!disposed) setBusy(false);
    }
  }
  async function refresh() {
    await run(async () => {
      const oldContext = context();
      setContext({});
      setRenderOutput(null);
      setEdits([]);
      setTasks([]);
      const project = await publisherHost.inspect();
      if (disposed) return;
      const old = source();
      if (project?.id !== old?.id) {
        setMultiple(false);
        setSelectedIds([]);
        setAssignments({});
        setAssignmentResults({});
        setAssignmentTasks({});
      }
      setSource(project);
      setSequenceId(
        project?.id === old?.id &&
          project?.sequences.some((s) => s.id === sequenceId())
          ? sequenceId()
          : (project?.activeSequenceId ?? project?.sequences[0]?.id ?? ''),
      );
      const production = contextApi.launchProject(props.launchContext);
      setContext({ project: production });
      const editList = await contextApi.edits(client(), production.id);
      if (disposed) return;
      setEdits(editList);
      const sameProduction = oldContext.project?.id === production.id;
      const selectedEdit = sameProduction
        ? editList.find((item) => item.id === oldContext.edit?.id)
        : undefined;
      setContext({
        project: production,
        edit: selectedEdit,
      });
      if (selectedEdit) {
        const taskList = await contextApi.tasks(client(), selectedEdit.id);
        if (disposed) return;
        setTasks(taskList);
        setContext((value) => ({
          ...value,
          task: taskList.find((item) => item.id === oldContext.task?.id),
        }));
      }
      report(
        !project
          ? 'Open a Premiere project, then refresh sequences.'
          : !editList.length
            ? 'No Edits are available in this production.'
            : 'Choose an Edit and task.',
      );
    });
  }
  onMount(() => {
    void refresh();
    const production = props.launchContext?.projectName;
    if (production) {
      void publisherFiles
        .projectFolder(production)
        .then((folder) => {
          if (!disposed) setDependencyRoot((current) => current ?? folder);
        })
        .catch(() => {
          if (!disposed)
            setError(
              'The production folder is unavailable. Mount the BUCK server or use Choose media root.',
            );
        });
    }
    void publisherFiles
      .listPresets()
      .then((list) => {
        if (!disposed) {
          setPresets(list);
          if (!preset() && list.length === 1) setPreset(list[0]);
        }
      })
      .catch(() => {
        // The shared folder may be unavailable; the explicit picker remains available.
      });
  });
  async function choose(level: 'edit' | 'task', id: string) {
    await run(async () => {
      const list = { edit: edits(), task: tasks() }[level];
      const entity = list.find((item) => item.id === id);
      const old = context();
      setRenderOutput(null);
      if (level === 'edit') {
        setContext({
          project: old.project,
          edit: entity,
        });
        setTasks([]);
        if (entity) {
          const list = await contextApi.tasks(client(), entity.id);
          if (!disposed) {
            setTasks(list);
            if (!list.length) report('No tasks are available for this Edit.');
          }
        }
      }
      if (level === 'task') setContext({ ...old, task: entity });
    });
  }
  const sequence = () => source()?.sequences.find((s) => s.id === sequenceId());
  async function resolveOutput() {
    await run(async () => {
      const project = source(),
        selected = sequence(),
        selectedContext = context(),
        file = preset(),
        fallback = folder();
      if (
        !project ||
        !selected ||
        !selectedContext.project ||
        !selectedContext.edit ||
        !selectedContext.task ||
        !file
      )
        throw new Error('Choose a sequence, BUCK Edit/task and preset first.');
      await contextApi.validate(client(), selectedContext as EditContext);
      const extension = await publisherHost.extension({
        project: { id: project.id, name: project.name, path: project.path },
        sequence: selected,
        presetPath: file.nativePath,
        outputFolder: fallback?.nativePath ?? '/',
        range: range(),
      });
      const output = await resolveRenderOutput(
        client(),
        publisherFiles,
        selectedContext as EditContext,
        extension,
      );
      if (disposed) return;
      setRenderOutput(output);
      setFolder(output.folder);
      report(
        `BUCK5 output resolved as version ${output.version}: ${output.path}`,
      );
    });
  }
  function plan(): ExportPlan {
    const project = source(),
      selected = sequence(),
      selectedContext = context(),
      file = preset(),
      output = renderOutput()?.folder ?? folder(),
      resolved = renderOutput();
    if (!project || !selected) throw new Error('Choose a Premiere sequence.');
    if (
      !selectedContext.project ||
      !selectedContext.edit ||
      !selectedContext.task
    )
      throw new Error('Choose a BUCK Edit/task context.');
    if (!file || !output)
      throw new Error(
        'Choose an export preset and resolve the BUCK5 output path.',
      );
    return {
      project: { id: project.id, name: project.name, path: project.path },
      sequence: { ...selected },
      context: selectedContext as EditContext,
      presetPath: file.nativePath,
      outputFolder: output.nativePath,
      outputPath: resolved?.path,
      outputVersion: resolved?.version,
      range: range(),
    };
  }
  async function validate() {
    const value = plan();
    validatePlan(value, await publisherHost.inspect());
    await contextApi.validate(client(), value.context);
    if (disposed) throw new Error('Publisher closed.');
    return value;
  }
  async function desktop() {
    await run(async () => {
      const value = await validate();
      const session = await props.connection.launchTool(
        'Publisher',
        (session) => {
          if (disposed) {
            session.close();
            return;
          }
          sessions.add(session);
          attachPublisher(
            session,
            value,
            publisherHost,
            () => contextApi.validate(client(), value.context),
            report,
          );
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
          'Selection is ready in Desktop Publisher. Use Validate selection to check it.',
        );
    });
  }
  const rehearsalReasons = () =>
    rehearsalBlockers({
      busy: busy(),
      selection: !!source() && validRehearsalSelection(),
      preset: !!preset(),
      multiple: multiple(),
      destination: !!(renderOutput()?.folder ?? folder()),
      mediaRoot: !!dependencyRoot(),
      fullRange: range() === 'full',
    });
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
        resolved = !multiple() && ids.length === 1 ? renderOutput() : null,
        output =
          resolved?.folder ??
          folder() ??
          (multiple() ? dependencyRoot() : null),
        root = dependencyRoot();
      if (!project || !validRehearsalSelection() || !file || !output || !root)
        throw new Error(
          'Choose a timeline, preset, test folder and project folder.',
        );
      const selectedContext = context();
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
      const publishContext =
        !multiple() &&
        selectedContext.project &&
        selectedContext.edit &&
        selectedContext.task
          ? await contextApi.validate(client(), selectedContext as EditContext)
          : undefined;
      const mapped = multiple() ? await assignedOutputs(true) : null;
      const sequenceFolders = new Map<string, ExportFolder>();
      const values: HostExportPlan[] = ids.map((id) => {
        const selected = project.sequences.find(
          (sequence) => sequence.id === id,
        );
        if (!selected)
          throw new Error('A selected sequence is missing. Refresh Publisher.');
        const destination = mapped?.get(id)?.output ?? resolved;
        sequenceFolders.set(id, destination?.folder ?? output);
        return {
          project: { id: project.id, name: project.name, path: project.path },
          sequence: { ...selected },
          context: mapped?.get(id)?.context ?? publishContext,
          previewPresetPath,
          presetPath: file.nativePath,
          outputFolder: (destination?.folder ?? output).nativePath,
          outputPath: destination?.path,
          outputVersion: destination?.version,
          range: range(),
        };
      });
      const session = await props.connection.launchTool(
        'Publisher',
        (session) => {
          if (disposed) {
            session.close();
            return;
          }
          sessions.add(session);
          attachRehearsalBatch(
            session,
            values,
            root,
            output,
            file,
            rehearsalHost,
            report,
            sequenceFolders,
          );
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
  async function exportTest() {
    await run(async () => {
      const value = await validate(),
        output = renderOutput()?.folder ?? folder(),
        file = preset();
      if (!output || !file) return;
      await testExport(
        publisherHost,
        value,
        output,
        file,
        () => !disposed,
        report,
      );
    });
  }
  const canResolve = () =>
    !!(
      sequence() &&
      context().project &&
      context().edit &&
      context().task &&
      preset()
    );
  const ready = () => canResolve() && !!renderOutput()?.folder;
  function details() {
    const selected = sequence();
    if (!selected) return '';
    try {
      const r = rangeInfo(selected, range());
      return `${selected.width} × ${selected.height} · ${r.fps.toFixed(3)} fps · ${r.frames} frames · ${r.seconds.toFixed(2)} s`;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }
  return (
    <div class="workfiles">
      <div class="card-heading">Publisher · export preview</div>
      <p class="connection-message">
        Choose a sequence and Edit/task, then make a test export. Publish
        registration is not enabled yet.
      </p>
      <div class="action-row">
        <button type="button" disabled={busy()} onClick={() => void refresh()}>
          Refresh sequences
        </button>
      </div>
      <Choice
        label="Timeline"
        items={(source()?.sequences ?? []).map((s) => ({
          id: s.id,
          name:
            (source()?.sequences.filter((other) => other.name === s.name)
              .length ?? 0) > 1
              ? `${s.name} [${s.id.slice(0, 6)}]`
              : s.name,
          type: 'PremiereSequence',
        }))}
        value={sequenceId()}
        disabled={busy()}
        onChange={(id) => {
          setSequenceId(id);
          setRenderOutput(null);
        }}
      />
      <p class="connection-message">{details()}</p>
      <label class="field-row">
        <span class="field-label">Production</span>
        <input
          class="field-value"
          aria-label="Publisher Production"
          readOnly
          value={props.launchContext?.projectName ?? ''}
          placeholder="Launch Premiere from BUCK5"
        />
      </label>
      <Choice
        label="Edit"
        items={edits()}
        value={context().edit?.id ?? ''}
        disabled={busy()}
        onChange={(id) => void choose('edit', id)}
      />
      <Choice
        label="Task"
        items={tasks()}
        value={context().task?.id ?? ''}
        disabled={busy()}
        onChange={(id) => void choose('task', id)}
      />
      <label class="field-row">
        <span class="field-label">Range</span>
        <select
          class="field-value"
          aria-label="Publisher range"
          disabled={busy()}
          onChange={(e) => setRange(e.currentTarget.value as ExportRange)}
        >
          <option value="full" selected={range() === 'full'}>
            Full sequence
          </option>
          <option value="in-out" selected={range() === 'in-out'}>
            Sequence In / Out
          </option>
        </select>
      </label>
      <label class="field-row">
        <span class="field-label">MOV preset</span>
        <select
          class="field-value"
          aria-label="Publisher encoding preset"
          disabled={busy()}
          value={preset()?.nativePath ?? ''}
          onChange={(event) => {
            setPreset(
              presets().find(
                (item) => item.nativePath === event.currentTarget.value,
              ) ?? null,
            );
            setRenderOutput(null);
          }}
        >
          <option value="">Choose shared preset…</option>
          <For each={presets()}>
            {(item) => <option value={item.nativePath}>{item.name}</option>}
          </For>
        </select>
      </label>
      <p class="connection-message">
        Preset: {preset()?.name ?? 'Choose an .epr file'}
        {presets().length ? ' · BUCK shared AME presets' : ''}
      </p>
      <p class="connection-message">
        MP4 preview preset: {previewPresetName} · exports the same timeline
        independently of the MOV.
      </p>
      <p class="connection-message">
        Test folder: {folder()?.nativePath ?? 'Choose a destination'}
      </p>
      <p class="connection-message">
        BUCK5 output:{' '}
        {renderOutput()
          ? `${renderOutput()?.path} (v${renderOutput()?.version})`
          : 'Resolve from the selected template and context'}
      </p>
      <div class="action-row connection-actions">
        <button
          type="button"
          disabled={busy()}
          onClick={() =>
            void run(async () => {
              const value = await publisherFiles.pickPreset();
              if (!disposed && value) {
                setPreset(value);
                setRenderOutput(null);
              }
            })
          }
        >
          Choose preset
        </button>
        <button
          type="button"
          disabled={busy()}
          onClick={() =>
            void run(async () => {
              const value = await publisherFiles.pickFolder();
              if (!disposed && value) {
                setFolder(value);
                setRenderOutput(null);
              }
            })
          }
        >
          Choose test folder
        </button>
        <button
          type="button"
          disabled={busy() || !canResolve()}
          onClick={() => void resolveOutput()}
        >
          Resolve output path
        </button>
      </div>
      <div class="action-row connection-actions">
        <button
          type="button"
          disabled={busy() || !ready()}
          onClick={() => void desktop()}
        >
          Inspect in Desktop
        </button>
        <button
          type="button"
          disabled={busy() || !ready()}
          onClick={() => void exportTest()}
        >
          Test export
        </button>
      </div>
      <div class="card-heading">Premiere rehearsal</div>
      <p class="connection-message">
        Test the Desktop Publisher steps with a MOV preset and Full sequence. No
        Aquarium context is required. Publish saves this project, writes a local
        OTIO and queues independent MOV and MP4 exports in Media Encoder.
        Aquarium uploads are skipped.
      </p>
      <label class="sequence-choice">
        <input
          type="checkbox"
          aria-label="Publish multiple sequences"
          checked={multiple()}
          disabled={busy()}
          onChange={(event) => {
            const checked = event.currentTarget.checked;
            setMultiple(checked);
            if (checked && !selectedIds().length && sequenceId())
              selectSequences([sequenceId()]);
          }}
        />
        <span>Publish multiple sequences</span>
      </label>
      <Show when={multiple()}>
        <SequenceSelection
          sequences={source()?.sequences ?? []}
          selected={selectedIds()}
          disabled={busy()}
          onChange={selectSequences}
        />
        <SequenceAssignments
          sequences={selectedIds().flatMap(
            (id) => source()?.sequences.filter((s) => s.id === id) ?? [],
          )}
          edits={edits()}
          tasks={assignmentTasks()}
          rows={assignments()}
          results={assignmentResults()}
          disabled={busy()}
          change={(id, field, value) => void assign(id, field, value)}
          check={() =>
            void run(async () => {
              setAssignmentResults({});
              await assignedOutputs();
            })
          }
          apply={() =>
            void run(async () => {
              const selected = context();
              if (!selected.edit || !selected.task)
                throw new Error('Choose the Edit and Task above first.');
              const edit = selected.edit,
                task = selected.task;
              const list = await contextApi.tasks(client(), edit.id);
              if (!list.some((item) => item.id === task.id))
                throw new Error('Refresh the selected Task.');
              setAssignmentTasks((current) => ({
                ...current,
                [edit.id]: list,
              }));
              setAssignments((rows) =>
                Object.fromEntries(
                  Object.entries(rows).map(([id, row]) => [
                    id,
                    selectedIds().includes(id)
                      ? { ...row, editId: edit.id, taskId: task.id }
                      : row,
                  ]),
                ),
              );
              setAssignmentResults({});
            })
          }
        />
      </Show>
      <p class="connection-message">
        Project folder for media checks:{' '}
        {dependencyRoot()?.nativePath ?? 'Choose the server project folder'}
      </p>
      <Show when={dependencyRoot()}>
        <p class="connection-message">
          Mapped media root:{' '}
          {dependencyRoot() ? canonicalPath(dependencyRoot()?.nativePath) : ''}.
          Reopen Desktop rehearsal after changing this folder.
        </p>
      </Show>
      <div class="action-row connection-actions">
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
        <button
          type="button"
          disabled={rehearsalReasons().length > 0}
          onClick={() => void rehearsal()}
        >
          Rehearse in Desktop
        </button>
      </div>
      <Show when={rehearsalReasons().length > 0}>
        <p class="connection-message" role="status">
          Rehearsal unavailable: {rehearsalReasons().join(' ')}
        </p>
      </Show>
      <Show when={busy()}>
        <p class="connection-message">Working…</p>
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
