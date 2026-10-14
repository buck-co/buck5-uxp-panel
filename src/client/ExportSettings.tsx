import { For, Show } from 'solid-js';
import type { ExportRange, PickedFile } from '../publisher/types';

/** Range, AME queue start and MOV preset for the Desktop publish. */
export default function ExportSettings(props: {
  busy: boolean;
  range: ExportRange;
  setRange: (value: ExportRange) => void;
  startQueue: boolean;
  setStartQueue: (value: boolean) => void;
  preset: PickedFile | null;
  presets: PickedFile[];
  setPreset: (value: PickedFile | null) => void;
}) {
  return (
    <>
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
            aria-pressed={props.range === 'full'}
            disabled={props.busy}
            onClick={() => props.setRange('full')}
          >
            Full Sequence
          </button>
          <button
            type="button"
            aria-pressed={props.range === 'in-out'}
            disabled={props.busy}
            onClick={() => props.setRange('in-out')}
          >
            In and out
          </button>
        </div>
      </div>
      <Show when={props.range === 'in-out'}>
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
          checked={props.startQueue}
          disabled={props.busy}
          onChange={(event) => props.setStartQueue(event.currentTarget.checked)}
        />
        <span>Start render queue in Media Encoder</span>
      </label>
      <Show when={props.startQueue}>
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
          disabled={props.busy}
          onChange={(event) =>
            props.setPreset(
              props.presets.find(
                (item) => item.nativePath === event.currentTarget.value,
              ) ?? null,
            )
          }
        >
          <option value="" selected={!props.preset}>
            Choose shared preset…
          </option>
          <For each={props.presets}>
            {(item) => (
              <option
                value={item.nativePath}
                selected={props.preset?.nativePath === item.nativePath}
              >
                {item.name}
              </option>
            )}
          </For>
        </select>
      </label>
    </>
  );
}
