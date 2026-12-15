import { For } from 'solid-js';
import { creativesOf, type SequenceAssignment } from '../publisher/assignments';
import type { PublisherEdit, SequenceInfo } from '../publisher/types';

export type MappingKey = 'creativeId' | 'editId' | 'taskId';

export default function SequenceAssignments(props: {
  sequence: SequenceInfo;
  row: SequenceAssignment;
  edits: PublisherEdit[];
  disabled: boolean;
  change: (field: MappingKey, value: string) => void;
}) {
  const choices = (key: MappingKey) => {
    const edits = props.edits.filter(
      (e) => e.editGroup.id === props.row.creativeId,
    );
    if (key === 'creativeId') return creativesOf(props.edits);
    if (key === 'editId') return edits;
    return edits.find((e) => e.id === props.row.editId)?.tasks ?? [];
  };
  return (
    <div class="mapping-fields">
      <For each={['creativeId', 'editId', 'taskId'] as const}>
        {(key, i) => {
          const label = ['Creative', 'Edit', 'Task'][i()];
          return (
            <label class="mapping-field">
              <span>{label}</span>
              <select
                class="field-value"
                aria-label={`${label} for ${props.sequence.name}`}
                disabled={props.disabled || !choices(key).length}
                onChange={(event) =>
                  props.change(key, event.currentTarget.value)
                }
              >
                <option value="" selected={!props.row[key]}>
                  Choose…
                </option>
                <For each={choices(key)}>
                  {(item) => (
                    <option
                      value={item.id}
                      selected={item.id === props.row[key]}
                    >
                      {item.name}
                    </option>
                  )}
                </For>
              </select>
            </label>
          );
        }}
      </For>
    </div>
  );
}
