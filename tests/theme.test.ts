import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import {
  contrast,
  parseTokens,
  renderTheme,
  themeTokens,
} from '../scripts/generate-theme';
import { isDark } from '../src/client/theme';

const css = `:root {\n  --base-200: 229 231 235;\n  --base-content: 55 55 55;\n  --muted: 160 160 160;\n}\n.dark {\n  --base-200: 30 30 30;\n  --base-content: 200 200 200;\n  --muted: 75 85 99;\n}\n`;

describe('theme tokens', () => {
  test('flattens rgb triplets to hex and adds secondary text', () => {
    const tokens = themeTokens(css);
    expect(tokens.dark['base-200']).toBe('#1e1e1e');
    expect(tokens.light['text-secondary']).toBe('#5c5c5c');
    expect(tokens.dark['text-secondary']).toBe('#9a9a9a');
    const output = renderTheme(tokens);
    expect(output).not.toMatch(/rgb|var\(/);
    expect(output).toContain('.dark {');
  });
  test('rejects a dark block missing tokens', () => {
    expect(() =>
      themeTokens(':root {\n  --muted: 1 2 3;\n}\n.dark {\n}\n'),
    ).toThrow('muted');
    expect(() => parseTokens('--x: 300 0 0;')).toThrow('out of range');
  });
  test('committed theme keeps secondary text readable', async () => {
    const generated = await readFile('src/client/theme.generated.css', 'utf8');
    expect(generated).not.toContain('rgb(');
    for (const mode of [':root', '.dark']) {
      const body = generated.split(`${mode} {`)[1].split('}')[0];
      const value = (name: string) =>
        new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(body)?.[1] as string;
      for (const surface of ['base-100', 'base-200'])
        expect(
          contrast(value('text-secondary'), value(surface)),
        ).toBeGreaterThanOrEqual(4.5);
    }
  });
  test('maps Premiere themes onto light and dark', () => {
    expect(['light', 'lightest', 'dark', 'darkest'].map(isDark)).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });
});
