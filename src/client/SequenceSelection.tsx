import { createSignal, For, Show } from 'solid-js';
import type { SequenceInfo } from '../publisher/types';

export default function SequenceSelection(props: {
  sequences: SequenceInfo[];
  selected: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [filter, setFilter] = createSignal('');
  const missing = () =>
    props.selected.filter(
      (id) => !props.sequences.some((sequence) => sequence.id === id),
    );
  return (
    <div class="sequence-selection">
      <label class="field-row">
        <span class="field-label">Find</span>
        <input
          class="field-value"
          aria-label="Find sequences"
          type="text"
          value={filter()}
          disabled={props.disabled}
          onInput={(event) => setFilter(event.currentTarget.value)}
        />
      </label>
      <p class="connection-message">
        {props.selected.length} sequence(s) selected. Each gets its own MOV and
        OTIO.
      </p>
      <div class="sequence-list">
        <For
          each={props.sequences.filter((sequence) =>
            sequence.name.toLowerCase().includes(filter().toLowerCase()),
          )}
        >
          {(sequence) => (
            <label class="sequence-choice">
              <input
                type="checkbox"
                aria-label={`Export sequence ${sequence.name} [${sequence.id}]`}
                checked={props.selected.includes(sequence.id)}
                disabled={props.disabled}
                onChange={(event) =>
                  props.onChange(
                    event.currentTarget.checked
                      ? [
                          ...props.selected.filter((id) => id !== sequence.id),
                          sequence.id,
                        ]
                      : props.selected.filter((id) => id !== sequence.id),
                  )
                }
              />
              <span>
                {sequence.name}
                {props.sequences.filter((other) => other.name === sequence.name)
                  .length > 1
                  ? ` [${sequence.id.slice(0, 8)}]`
                  : ''}
              </span>
            </label>
          )}
        </For>
      </div>
      <Show when={missing().length}>
        <p class="error">
          {missing().length} selected sequence(s) are no longer available. Clear
          the selection and choose again.
        </p>
      </Show>
      <button
        type="button"
        disabled={props.disabled || !props.selected.length}
        onClick={() => props.onChange([])}
      >
        Clear sequence selection
      </button>
    </div>
  );
}
