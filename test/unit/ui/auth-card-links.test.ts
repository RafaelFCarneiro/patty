import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const AA_NORMAL_TEXT = 4.5;
const CARD_OVER_BRIGHTEST_GLOW = [21, 22, 42];

const css = readFileSync('ui/app.css', 'utf-8');

const luminance = (rgb: readonly number[]): number => {
  const [red = 0, green = 0, blue = 0] = rgb
    .map((channel) => channel / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

const contrast = (text: readonly number[], background: readonly number[]): number =>
  (luminance(text) + 0.05) / (luminance(background) + 0.05);

const hexColor = (name: string): number[] => {
  const [, hex = ''] = new RegExp(`${name}: #([0-9a-f]{6})`).exec(css) ?? [];
  return [0, 2, 4].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
};

describe('a link on a sign-in card', () => {
  it('has a color of its own wherever it stands, readable on the dark card', () => {
    const [, color = ''] = /^\.auth-card a \{\s*color: var\((--[a-z-]+)\);/m.exec(css) ?? [];

    expect(contrast(hexColor(color), CARD_OVER_BRIGHTEST_GLOW)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });
});
