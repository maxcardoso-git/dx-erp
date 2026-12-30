import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const css = readFileSync('src/app/tokens.css', 'utf8');
const themeInit = readFileSync('public/theme-init.js', 'utf8');

function tokens(selector: string): Record<string, string> {
  const block = css.slice(css.indexOf(selector)).split('}')[0] ?? '';
  return Object.fromEntries(
    [...block.matchAll(/--([a-z-]+): (#[0-9A-F]{6})/g)].map((match) => [match[1], match[2]]),
  );
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe.each([
  ['claro', ':root'],
  ['escuro', '[data-theme="dark"]'],
])('contraste no tema %s', (_name, selector) => {
  const color = tokens(selector);

  it.each([
    ['title', 'surface', 4.5],
    ['title', 'canvas', 4.5],
    ['text', 'surface', 4.5],
    ['text', 'canvas', 4.5],
    ['muted', 'surface', 4.5],
    ['success', 'surface', 4.5],
    ['warning', 'surface', 4.5],
    ['danger', 'surface', 4.5],
    ['on-action', 'action', 4.5],
    ['on-action', 'action-hover', 4.5],
    ['on-action', 'action-pressed', 4.5],
    ['control-border', 'surface', 3],
    ['focus', 'surface', 3],
    ['focus', 'canvas', 3],
  ])('%s sobre %s', (front, back, minimum) => {
    expect(contrast(color[front] ?? '', color[back] ?? '')).toBeGreaterThanOrEqual(minimum);
  });
});

describe('tema antes da primeira pintura', () => {
  it.each([
    [null, false, 'light'],
    [null, true, 'light'],
    ['escuro', false, 'dark'],
    ['sistema', true, 'dark'],
    ['sistema', false, 'light'],
  ])('escolha %s com sistema escuro=%s aplica %s', (saved, systemDark, expected) => {
    if (saved) localStorage.setItem('supply:tema', saved);
    vi.stubGlobal('matchMedia', () => ({ matches: systemDark }));
    new Function(themeInit)();
    expect(document.documentElement.dataset['theme']).toBe(expected);
  });
});
