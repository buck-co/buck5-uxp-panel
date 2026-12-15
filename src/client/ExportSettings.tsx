import { Show } from 'solid-js';
import type { Master } from '../publisher/masters';
import type { ExportRange } from '../publisher/types';
import PanelAction from './PanelAction';

/** The export range applies to all selected sequences. */
export default function ExportSettings(props: {
  busy: boolean;
  range: ExportRange;
  setRange: (value: ExportRange) => void;
}) {
  return (
    <div>
      <div class="range-field">
        <span class="range-label">Range</span>
        {/* biome-ignore lint/a11y/useSemanticElements: Premiere UXP uses flex containers for grouped controls. */}
        <div class="master-switch" role="group" aria-label="Export range">
          <PanelAction
            pressed={props.range === 'full'}
            disabled={props.busy}
            onClick={() => props.setRange('full')}
          >
            Full Sequence
          </PanelAction>
          <PanelAction
            pressed={props.range === 'in-out'}
            disabled={props.busy}
            onClick={() => props.setRange('in-out')}
          >
            In and out
          </PanelAction>
        </div>
      </div>
      <Show when={props.range === 'in-out'}>
        <p class="connection-message">OTIO contains the full timeline.</p>
      </Show>
    </div>
  );
}

export function MasterSwitch(props: {
  label: string;
  value: Master;
  inherited?: boolean;
  disabled: boolean;
  change: (value: Master) => void;
  reset?: () => void;
}) {
  return (
    <div class="master-switch">
      <Show when={props.reset}>
        <PanelAction
          pressed={!!props.inherited}
          disabled={props.disabled}
          onClick={() => props.reset?.()}
        >
          Use batch
        </PanelAction>
      </Show>
      <PanelAction
        label={`${props.label} ProRes 422 HQ`}
        pressed={!props.inherited && props.value === 'hq'}
        disabled={props.disabled}
        onClick={() => props.change('hq')}
      >
        422 HQ
      </PanelAction>
      <PanelAction
        label={`${props.label} ProRes 4444`}
        pressed={!props.inherited && props.value !== 'hq'}
        disabled={props.disabled}
        onClick={() => props.change(props.value === 'alpha' ? 'alpha' : 'rgb')}
      >
        4444
      </PanelAction>
      <label>
        <input
          type="checkbox"
          aria-label={`${props.label} Alpha`}
          checked={props.value === 'alpha'}
          disabled={props.disabled || props.value === 'hq'}
          onChange={(e) =>
            props.change(e.currentTarget.checked ? 'alpha' : 'rgb')
          }
        />{' '}
        Alpha
      </label>
    </div>
  );
}
