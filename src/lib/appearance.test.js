import { describe, expect, it } from 'vitest';
import { ACCENTS, DEFAULT_APPEARANCE, MENUS, appearanceVars, channels, resolveAppearance } from './appearance.js';

const light = (hex) => {
  const [r, g, b] = channels(hex).split(' ').map((n) => { const c = n / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

describe('appearance', () => {
  it('keeps every colour choice readable', () => {
    for (const a of ACCENTS) {
      expect(contrast(a.main, '#FFFFFF'), `${a.label} text on white`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(a.main, a.soft), `${a.label} text on its tint`).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#11161C', a.bright), `dark text on a ${a.label} button`).toBeGreaterThanOrEqual(4.5);
    }
    for (const m of MENUS) {
      expect(contrast('#FFFFFF', m.main), `white on ${m.label}`).toBeGreaterThanOrEqual(7);
      for (const a of ACCENTS) expect(contrast(a.bright, m.main), `${a.label} on ${m.label}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('falls back to the default for anything it does not know', () => {
    expect(resolveAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(resolveAppearance({ accent: 'url(x)', menu: 3, background: false })).toEqual({ ...DEFAULT_APPEARANCE, background: false });
    expect(appearanceVars({ accent: 'blue' })['--brand']).toBe('29 78 216');
  });
});
