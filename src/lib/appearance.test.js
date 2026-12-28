import { describe, expect, it } from 'vitest';
import { ACCENTS, AURORA, DEFAULT_APPEARANCE, LOOK, MENUS, MUTED_ON_FILL, PAGES, PATTERNS, SCHEMES, WARM, appearanceVars, resolveAppearance, schemeOf } from './appearance.js';
import { SCENES } from '../components/backgroundScenes.js';
import { DARK, HUES, LIGHT, channels } from './themeColours.js';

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
      if (!m.dark) {
        expect(contrast('#FFFFFF', m.main), `white on ${m.label}`).toBeGreaterThanOrEqual(7);
        for (const a of ACCENTS) expect(contrast(a.bright, m.main), `${a.label} on ${m.label}`).toBeGreaterThanOrEqual(3);
      } else for (const a of ACCENTS) expect(contrast(a.main, m.main), `${a.label} on ${m.label}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps text readable in light and in dark', () => {
    for (const [mode, c] of Object.entries({ light: LIGHT, dark: DARK })) {
      for (const behind of [c.surface, c.elevated, c.paper]) {
        expect(contrast(c.ink, behind), `${mode} text`).toBeGreaterThanOrEqual(7);
        expect(contrast(c.muted, behind), `${mode} help text`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast('#FFFFFF', c.solid), `${mode} white on a dark box`).toBeGreaterThanOrEqual(7);
      for (const hue of HUES) for (const shade of [700, 800, 900]) {
        for (const behind of [c.surface, c[`${hue}-50`]]) expect(contrast(c[`${hue}-${shade}`], behind), `${mode} ${hue} ${shade}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const a of ACCENTS) for (const behind of [DARK.surface, DARK.paper, a.dark]) expect(contrast(a.bright, behind), `${a.label} in dark`).toBeGreaterThanOrEqual(4.5);
    expect(Object.keys(DARK)).toEqual(Object.keys(LIGHT));
  });

  it('keeps text readable on every page background (F-393)', () => {
    for (const p of PAGES) for (const [mode, c] of Object.entries({ light: LIGHT, dark: DARK })) for (const stop of p[mode]) {
      expect(contrast(c.ink, stop), `${p.label} ${mode} text`).toBeGreaterThanOrEqual(7);
      expect(contrast(c.muted, stop), `${p.label} ${mode} help text`).toBeGreaterThanOrEqual(4.5);
      for (const a of ACCENTS) expect(contrast(mode === 'light' ? a.main : a.bright, stop), `${a.label} links on ${p.label} ${mode}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(appearanceVars({ look: LOOK, page: 'sky' })['--page']).toBe('linear-gradient(135deg, #EDF5FF, #EDF5FF)');
    expect(appearanceVars({ look: LOOK, page: 'red;}' })['--page']).toBe('none');
  });

  it('has a drawing for every pattern, and keeps text readable on their filled areas', () => {
    expect(PATTERNS.map((p) => p.id)).toEqual(Object.keys(SCENES));
    const over = (behind, top, alpha) => {
      const [b, t] = [behind, top].map((hex) => channels(hex).split(' ').map(Number));
      return `#${b.map((n, i) => Math.round(n + (t[i] - n) * alpha).toString(16).padStart(2, '0')).join('')}`;
    };
    for (const [mode, c] of Object.entries({ light: LIGHT, dark: DARK })) for (const { label, fill } of PATTERNS.filter((p) => p.fill)) {
      const colours = { ink: [c.ink], warm: [WARM], aurora: Object.values(AURORA[mode]), brand: ACCENTS.map((a) => (mode === 'light' ? a.main : a.bright)) }[fill.with];
      for (const behind of [c.surface, ...PAGES.flatMap((p) => p[mode])]) for (const colour of colours) {
        const filled = over(behind, colour, fill[mode]);
        expect(contrast(c.ink, filled), `${label} ${mode} text`).toBeGreaterThanOrEqual(7);
        expect(contrast(mode === 'light' ? MUTED_ON_FILL : c.muted, filled), `${label} ${mode} help text on ${behind}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps a saved pattern, and what was chosen before there were several', () => {
    expect(resolveAppearance({ look: LOOK, pattern: 'hexagons' }).pattern).toBe('hexagons');
    expect(resolveAppearance({ look: LOOK, pattern: 'lava' }).pattern).toBe('data');
    expect(resolveAppearance({ look: LOOK, background: false })).toMatchObject({ background: false, pattern: 'data' });
  });

  it('starts the new plain look once, keeping mode, accent, text size and motion (decision 202)', () => {
    expect(resolveAppearance({ mode: 'dark', accent: 'blue', menu: 'plum', page: 'sky', pattern: 'hexagons', background: true, text: 'large' }))
      .toEqual({ ...DEFAULT_APPEARANCE, mode: 'dark', accent: 'blue', text: 'large' });
  });

  it('starts light, and keeps a saved choice of mode', () => {
    expect(resolveAppearance({ accent: 'blue' }).mode).toBe('light');
    expect(resolveAppearance({ mode: 'device' }).mode).toBe('device');
    expect(resolveAppearance({ mode: 'sepia' }).mode).toBe('light');
  });

  it('offers schemes made only of colours on the list, starting with the default', () => {
    for (const { id, accent, menu } of SCHEMES) {
      expect(resolveAppearance({ look: LOOK, accent, menu })).toEqual({ ...DEFAULT_APPEARANCE, accent, menu });
      expect(schemeOf({ look: LOOK, accent, menu })).toBe(id);
    }
    expect(schemeOf(DEFAULT_APPEARANCE)).toBe('light');
    expect(schemeOf({ accent: 'blue', menu: 'plum' })).toBe(null);
  });

  it('falls back to the default for anything it does not know', () => {
    expect(resolveAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(resolveAppearance({ accent: 'url(x)', menu: 3, background: false })).toEqual({ ...DEFAULT_APPEARANCE, background: false });
    expect(appearanceVars({ accent: 'blue' })['--brand']).toBe('29 78 216');
  });
});
