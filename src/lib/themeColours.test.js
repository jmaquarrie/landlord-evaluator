import { describe, expect, it } from 'vitest';
import { DARK, LIGHT, tailwindColours } from './themeColours.js';

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('semantic status tokens', () => {
  const kinds = ['good', 'warn', 'bad', 'info'];

  it('defines fill, soft, and ink tokens in both LIGHT and DARK with >= 4.5:1 contrast', () => {
    const tw = tailwindColours();
    for (const kind of kinds) {
      for (const suffix of ['', '-soft', '-ink']) {
        const key = `status-${kind}${suffix}`;
        expect(LIGHT[key]).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(DARK[key]).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(tw[key]).toBe(`rgb(var(--${key}) / <alpha-value>)`);
      }
      expect(contrast(LIGHT[`status-${kind}-ink`], LIGHT[`status-${kind}-soft`])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(DARK[`status-${kind}-ink`], DARK[`status-${kind}-soft`])).toBeGreaterThanOrEqual(4.5);
    }
  });
});
