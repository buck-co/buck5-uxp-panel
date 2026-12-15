// Premiere reports light, dark or darkest (lightest in some hosts). BUCK5 has
// one dark palette, so both dark themes share the .dark tokens.
type HostTheme = {
  getCurrent(): string;
  onUpdated?: {
    addListener(listener: (theme: string) => void): void;
    removeListener(listener: (theme: string) => void): void;
  };
};

import { createSignal } from 'solid-js';

export const isDark = (theme: string) => !theme.startsWith('light');

// For code that needs hex colors rather than CSS (icons); follows watchTheme.
const [dark, setDark] = createSignal(true);
export const darkTheme = dark;

/** Mirrors the host theme onto `.dark`; returns a disposer. */
export function watchTheme(target: HTMLElement) {
  const host = (document as Document & { theme?: HostTheme }).theme;
  const apply = (theme: string) => {
    target.classList.toggle('dark', isDark(theme));
    setDark(isDark(theme));
  };
  if (!host) {
    // Browser preview: Premiere's default is dark; ?theme=light to compare.
    const search = globalThis.location?.search ?? '';
    apply(/[?&]theme=light/.test(search) ? 'light' : 'dark');
    return () => {};
  }
  apply(host.getCurrent());
  host.onUpdated?.addListener(apply);
  return () => host.onUpdated?.removeListener(apply);
}
