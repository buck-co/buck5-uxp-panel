import type { ParentProps } from 'solid-js';

/** Native UXP buttons flatten their children into a single label. */
export default function PanelAction(
  props: ParentProps<{
    class?: string;
    label?: string;
    pressed?: boolean;
    disabled?: boolean;
    onClick: () => void;
  }>,
) {
  const activate = () => {
    if (!props.disabled) props.onClick();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: UXP requires a layout container for styled actions.
    <div
      role="button"
      class={`panel-action ${props.class ?? ''}`}
      tabIndex={props.disabled ? -1 : 0}
      aria-label={props.label}
      aria-pressed={props.pressed}
      aria-disabled={!!props.disabled}
      onClick={activate}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        if (!event.repeat) activate();
      }}
    >
      {props.children}
    </div>
  );
}
