import { publisherFiles } from '@publisher-files';
import { publisherHost } from '@publisher-host';
import { rehearsalHost } from '@rehearsal-host';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import type { BridgeSession } from '../connection/bridge';
import type { DesktopConnection } from '../connection/controller';
import { canonicalPath } from '../paths';
import { attachRehearsalBatch } from '../publisher/batch';
import { contextApi } from '../publisher/context';
import { attachPublisher } from '../publisher/driver';
import { testExport } from '../publisher/exporter';
import { rangeInfo, validatePlan } from '../publisher/model';
import type {
  Entity,
  ExportFolder,
  ExportPlan,
  ExportRange,
  HostExportPlan,
  PickedFile,
  ShotContext,
  SourceProject,
} from '../publisher/types';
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
export default function Publisher(props: { connection: DesktopConnection }) {
  const [source, setSource] = createSignal<SourceProject | null>(null),
    [sequenceId, setSequenceId] = createSignal('');
  const [projects, setProjects] = createSignal<Entity[]>([]),
    [sequences, setSequences] = createSignal<Entity[]>([]),
    [shots, setShots] = createSignal<Entity[]>([]),
    [tasks, setTasks] = createSignal<Entity[]>([]);
  const [context, setContext] = createSignal<Partial<ShotContext>>({}),
    [range, setRange] = createSignal<ExportRange>('full');
  const [preset, setPreset] = createSignal<PickedFile | null>(null),
    [folder, setFolder] = createSignal<ExportFolder | null>(null);
  const [dependencyRoot, setDependencyRoot] = createSignal<ExportFolder | null>(
    null,
  );
  const [busy, setBusy] = createSignal(false),
    [message, setMessage] = createSignal(''),
    [error, setError] = createSignal('');
  const [multiple, setMultiple] = createSignal(false),
    [selectedIds, setSelectedIds] = createSignal<string[]>([]);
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
      const [project, list] = await Promise.all([
        publisherHost.inspect(),
        contextApi.projects(client()),
      ]);
      if (disposed) return;
      const old = source();
      if (project?.id !== old?.id) {
        setMultiple(false);
        setSelectedIds([]);
      }
      setSource(project);
      setProjects(list);
      setContext({});
      setSequences([]);
      setShots([]);
      setTasks([]);
      setSequenceId(
        project?.id === old?.id &&
          project?.sequences.some((s) => s.id === sequenceId())
          ? sequenceId()
          : (project?.activeSequenceId ?? project?.sequences[0]?.id ?? ''),
      );
      if (!project) {
        report('Open a Premiere project, then refresh sequences.');
        return;
      }
      if (!project.path)
        report('Save this project as a BUCK workfile before exporting.');
      if (project.path) {
        try {
          const resolved = await contextApi.resolve(client(), project.path);
          if (disposed) return;
          setContext(resolved);
          const [sequenceList, shotList, taskList] = await Promise.all([
            contextApi.sequences(client(), resolved.project.id),
            contextApi.shots(client(), resolved.sequence.id),
            contextApi.tasks(client(), resolved.shot.id),
          ]);
          if (disposed) return;
          setSequences(sequenceList);
          setShots(shotList);
          setTasks(taskList);
          report('Shot/task resolved from the current workfile.');
        } catch {
          report('Choose the BUCK production, sequence, Shot and task below.');
        }
      }
    });
  }
  onMount(() => {
    void refresh();
  });
  async function choose(
    level: 'project' | 'sequence' | 'shot' | 'task',
    id: string,
  ) {
    await run(async () => {
      const list = {
          project: projects(),
          sequence: sequences(),
          shot: shots(),
          task: tasks(),
        }[level],
        entity = list.find((item) => item.id === id),
        old = context();
      if (level === 'project') {
        setContext(entity ? { project: entity } : {});
        setSequences([]);
        setShots([]);
        setTasks([]);
        if (entity) {
          const list = await contextApi.sequences(client(), id);
          if (!disposed) setSequences(list);
        }
      }
      if (level === 'sequence') {
        setContext({ project: old.project, sequence: entity });
        setShots([]);
        setTasks([]);
        if (entity) {
          const list = await contextApi.shots(client(), id);
          if (!disposed) setShots(list);
        }
      }
      if (level === 'shot') {
        setContext({
          project: old.project,
          sequence: old.sequence,
          shot: entity,
        });
        setTasks([]);
        if (entity) {
          const list = await contextApi.tasks(client(), id);
          if (!disposed) setTasks(list);
        }
      }
      if (level === 'task') setContext({ ...old, task: entity });
    });
  }
  const sequence = () => source()?.sequences.find((s) => s.id === sequenceId());
  function plan(): ExportPlan {
    const project = source(),
      selected = sequence(),
      selectedContext = context(),
      file = preset(),
      output = folder();
    if (!project || !selected) throw new Error('Choose a Premiere sequence.');
    if (
      !selectedContext.project ||
      !selectedContext.sequence ||
      !selectedContext.shot ||
      !selectedContext.task
    )
      throw new Error('Choose a BUCK Shot/task context.');
    if (!file || !output)
      throw new Error('Choose an export preset and test folder.');
    return {
      project: { id: project.id, name: project.name, path: project.path },
      sequence: { ...selected },
      context: selectedContext as ShotContext,
      presetPath: file.nativePath,
      outputFolder: output.nativePath,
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
  async function rehearsal() {
    await run(async () => {
      const project = source(),
        ids = rehearsalIds(),
        file = preset(),
        output = folder(),
        root = dependencyRoot();
      if (!project || !validRehearsalSelection() || !file || !output || !root)
        throw new Error(
          'Choose a timeline, preset, test folder and project folder.',
        );
      const values: HostExportPlan[] = ids.map((id) => {
        const selected = project.sequences.find(
          (sequence) => sequence.id === id,
        );
        if (!selected)
          throw new Error('A selected sequence is missing. Refresh Publisher.');
        return {
          project: { id: project.id, name: project.name, path: project.path },
          sequence: { ...selected },
          presetPath: file.nativePath,
          outputFolder: output.nativePath,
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
          `Rehearsal ready in Desktop for ${values.length} sequence(s). Validate checks paths. Publish saves the project once, writes OTIO and queues MOV per sequence; Aquarium steps are skipped.`,
        );
    });
  }
  async function exportTest() {
    await run(async () => {
      const value = await validate(),
        output = folder(),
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
  const ready = () => !!(sequence() && context().task && preset() && folder());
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
        Choose a sequence and Shot/task, then make a test export. Publish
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
        onChange={setSequenceId}
      />
      <p class="connection-message">{details()}</p>
      <Choice
        label="Production"
        items={projects()}
        value={context().project?.id ?? ''}
        disabled={busy()}
        onChange={(id) => void choose('project', id)}
      />
      <Choice
        label="BUCK seq."
        items={sequences()}
        value={context().sequence?.id ?? ''}
        disabled={busy()}
        onChange={(id) => void choose('sequence', id)}
      />
      <Choice
        label="Shot"
        items={shots()}
        value={context().shot?.id ?? ''}
        disabled={busy()}
        onChange={(id) => void choose('shot', id)}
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
      <p class="connection-message">
        Preset: {preset()?.name ?? 'Choose an .epr file'}
      </p>
      <p class="connection-message">
        Test folder: {folder()?.nativePath ?? 'Choose a destination'}
      </p>
      <div class="action-row connection-actions">
        <button
          type="button"
          disabled={busy()}
          onClick={() =>
            void run(async () => {
              const value = await publisherFiles.pickPreset();
              if (!disposed && value) setPreset(value);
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
              if (!disposed && value) setFolder(value);
            })
          }
        >
          Choose test folder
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
        OTIO and queues MOV in Media Encoder. Aquarium steps are skipped.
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
              setSelectedIds([sequenceId()]);
          }}
        />
        <span>Publish multiple sequences</span>
      </label>
      <Show when={multiple()}>
        <SequenceSelection
          sequences={source()?.sequences ?? []}
          selected={selectedIds()}
          disabled={busy()}
          onChange={setSelectedIds}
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
          disabled={
            busy() ||
            !validRehearsalSelection() ||
            !preset() ||
            !folder() ||
            !dependencyRoot() ||
            range() !== 'full'
          }
          onClick={() => void rehearsal()}
        >
          Rehearse in Desktop
        </button>
      </div>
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
