import type { IconNode } from 'lucide';
import { createEffect } from 'solid-js';
import { darkTheme } from './theme';
import { type ThemeToken, themeTokens } from './theme.generated';

const escapeAttribute = (value: unknown) =>
  String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// Lucide icons (https://lucide.dev/icons/). Premiere's UXP lays out SVG parsed
// from markup but not SVG built with createElementNS, so this sets the markup
// on a host span. The icon data is static library content, never user input.
// UXP SVG ignores currentColor (strokes render black), so the stroke is a theme
// token resolved to hex and redrawn when Premiere's theme changes.
export default function Icon(props: {
  icon: IconNode;
  size?: number;
  color?: ThemeToken;
}) {
  let host: HTMLElement | undefined;
  createEffect(() => {
    const size = props.size ?? 14;
    const stroke =
      themeTokens[darkTheme() ? 'dark' : 'light'][
        props.color ?? 'text-secondary'
      ];
    const children = props.icon
      .map(
        ([tag, attributes]) =>
          `<${tag} fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${Object.entries(
            attributes,
          )
            .filter(([, value]) => value != null)
            .map(([name, value]) => `${name}="${escapeAttribute(value)}"`)
            .join(' ')}/>`,
      )
      .join('');
    if (host)
      host.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${children}</svg>`;
  });
  return (
    <span
      class="icon"
      aria-hidden="true"
      ref={(element: HTMLElement) => {
        host = element;
      }}
    />
  );
}

// UXP draws <button> as a native control that shows only its text, so an
// icon inside one lays out at 0×0. Icon-only actions use a focusable div.
export function IconButton(props: {
  icon: IconNode;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const activate = () => {
    if (!props.disabled) props.onClick();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: see the UXP note above.
    <div
      class="icon-button"
      role="button"
      tabIndex={props.disabled ? -1 : 0}
      aria-label={props.label}
      aria-disabled={!!props.disabled}
      title={props.label}
      onClick={activate}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        activate();
      }}
    >
      <Icon icon={props.icon} size={16} color="base-content" />
    </div>
  );
}
