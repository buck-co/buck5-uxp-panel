/* biome-ignore-all lint/a11y/useSemanticElements: Premiere UXP requires flex rows rather than native HTML tables. */
/* biome-ignore-all lint/a11y/useFocusableInteractive: Table rows are not interactive; their native form controls provide keyboard focus. */
import { For } from 'solid-js';
import type { SequenceAssignment } from '../publisher/assignments';
import type { Entity, SequenceInfo } from '../publisher/types';

export default function SequenceAssignments(props: {
  sequences: SequenceInfo[];
  edits: Entity[];
  tasks: Record<string, Entity[]>;
  rows: Record<string, SequenceAssignment>;
  results: Record<string, string>;
  disabled: boolean;
  change: (
    id: string,
    field: 'editId' | 'taskId' | 'version',
    value: string,
  ) => void;
  apply: () => void;
  check: () => void;
}) {
  return (
    <div>
      <div class="card-heading">Sequence assignments</div>
      <p class="connection-message">
        Each sequence has its own destination. Blank version uses the next
        available version. Assignments stay in this panel until the project
        changes.
      </p>
      <div class="action-row">
        <button
          type="button"
          disabled={props.disabled || !props.sequences.length}
          onClick={props.apply}
        >
          Apply Edit / Task above to all rows
        </button>
        <button
          type="button"
          disabled={props.disabled || !props.sequences.length}
          onClick={props.check}
        >
          Check destinations
        </button>
      </div>
      <div
        role="table"
        aria-label="Sequence publishing assignments"
        style={{ overflow: 'auto' }}
      >
        <div
          role="row"
          style={{ display: 'flex', 'min-width': '620px', gap: '8px' }}
        >
          <span role="columnheader" style={{ flex: '2' }}>
            Sequence
          </span>
          <span role="columnheader" style={{ flex: '1' }}>
            Edit
          </span>
          <span role="columnheader" style={{ flex: '1' }}>
            Task
          </span>
          <span role="columnheader" style={{ width: '80px' }}>
            Version
          </span>
        </div>
        <For each={props.sequences}>
          {(sequence, index) => (
            <div>
              <div
                role="row"
                style={{
                  display: 'flex',
                  'min-width': '620px',
                  gap: '8px',
                  'margin-top': '8px',
                }}
              >
                <span role="cell" style={{ flex: '2' }}>
                  {index() + 1}/{props.sequences.length} - {sequence.name}
                </span>
                <select
                  style={{ flex: '1' }}
                  aria-label={`Edit for ${sequence.name}`}
                  disabled={props.disabled}
                  onChange={(e) =>
                    props.change(sequence.id, 'editId', e.currentTarget.value)
                  }
                >
                  <option value="" selected={!props.rows[sequence.id]?.editId}>
                    Choose Edit…
                  </option>
                  <For each={props.edits}>
                    {(edit) => (
                      <option
                        value={edit.id}
                        selected={props.rows[sequence.id]?.editId === edit.id}
                      >
                        {edit.name}
                      </option>
                    )}
                  </For>
                </select>
                <select
                  style={{ flex: '1' }}
                  aria-label={`Task for ${sequence.name}`}
                  disabled={props.disabled || !props.rows[sequence.id]?.editId}
                  onChange={(e) =>
                    props.change(sequence.id, 'taskId', e.currentTarget.value)
                  }
                >
                  <option value="" selected={!props.rows[sequence.id]?.taskId}>
                    Choose Task…
                  </option>
                  <For
                    each={props.tasks[props.rows[sequence.id]?.editId] ?? []}
                  >
                    {(task) => (
                      <option
                        value={task.id}
                        selected={props.rows[sequence.id]?.taskId === task.id}
                      >
                        {task.name}
                      </option>
                    )}
                  </For>
                </select>
                <input
                  style={{ width: '80px' }}
                  aria-label={`Version for ${sequence.name}`}
                  placeholder="Auto"
                  value={props.rows[sequence.id]?.version ?? ''}
                  disabled={props.disabled}
                  onChange={(e) =>
                    props.change(sequence.id, 'version', e.currentTarget.value)
                  }
                />
              </div>
              <p class="connection-message">
                {props.results[sequence.id] ?? 'Needs destination check'}
              </p>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
