// How the app looks to you: key colour, menu colour, font, text size and the moving background
// (F-361, F-362), and light or dark. Colours come from a short checked list, not a free picker, so text stays readable.
// Green, amber and red are left out: across the app they mean good, check and bad.

import { channels } from './themeColours.js';

/** `main` is for text and links on white, `bright` for button fills with dark text, `soft` for tints.
 *  In dark mode `bright` does the text and links, on `dark` for tints. */
export const ACCENTS = [
  { id: 'orange', label: 'Orange', main: '#C2410C', soft: '#FFF0EA', bright: '#FF7A59', dark: '#3A2019' },
  { id: 'blue', label: 'Blue', main: '#1D4ED8', soft: '#EAF1FF', bright: '#7DB0FF', dark: '#1B2A44' },
  { id: 'teal', label: 'Teal', main: '#0F766E', soft: '#E6F6F4', bright: '#2DD4BF', dark: '#12332F' },
  { id: 'violet', label: 'Violet', main: '#6D28D9', soft: '#F3EEFF', bright: '#B79CFF', dark: '#2C2346' },
  { id: 'pink', label: 'Pink', main: '#BE185D', soft: '#FDECF4', bright: '#F985B8', dark: '#3D1D2E' },
  { id: 'plum', label: 'Plum', main: '#7B2A8C', soft: '#F8EDFB', bright: '#DB93EA', dark: '#351C3E' },
];

export const MENUS = [
  { id: 'ink', label: 'Ink', main: '#11161C', soft: '#1A222B' },
  { id: 'navy', label: 'Navy', main: '#0F1E3D', soft: '#1A2C52' },
  { id: 'forest', label: 'Forest', main: '#10261F', soft: '#1B372E' },
  { id: 'plum', label: 'Plum', main: '#3A1549', soft: '#4D2460' }, // the logo's background
  { id: 'slate', label: 'Slate', main: '#334155', soft: '#41506A' },
];

/** Ready-made pairs of key and menu colour. Nothing extra is saved: a scheme is on when both its colours are. */
export const SCHEMES = [
  { id: 'classic', label: 'Classic', accent: 'orange', menu: 'ink' },
  { id: 'plum', label: 'Plum', accent: 'plum', menu: 'plum' },
];
export const schemeOf = (look) => SCHEMES.find((s) => s.accent === look.accent && s.menu === look.menu)?.id ?? null;

const FALLBACK = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
/** `web` is what to ask Google Fonts for; the standard pair is already in index.html. */
export const FONTS = [
  { id: 'standard', label: 'Standard', body: `Geist, Inter, ${FALLBACK}`, heading: `"Bricolage Grotesque", Geist, ${FALLBACK}` },
  { id: 'system', label: 'Your device’s font', body: FALLBACK, heading: FALLBACK },
  { id: 'inter', label: 'Inter', body: `Inter, ${FALLBACK}`, heading: `Inter, ${FALLBACK}`, web: 'Inter:wght@400;500;600;700' },
  { id: 'clear', label: 'Easy to read', body: `"Atkinson Hyperlegible", ${FALLBACK}`, heading: `"Atkinson Hyperlegible", ${FALLBACK}`, web: 'Atkinson+Hyperlegible:wght@400;700' },
];

export const TEXT_SIZES = [
  { id: 'small', label: 'Small', scale: '93.75%' },
  { id: 'standard', label: 'Standard', scale: '100%' },
  { id: 'large', label: 'Large', scale: '112.5%' },
];

export const MODES = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'device', label: 'Match device' },
];

export const DEFAULT_APPEARANCE = { mode: 'light', accent: 'orange', menu: 'ink', font: 'standard', text: 'standard', background: true };
const CHOICES = { mode: MODES, accent: ACCENTS, menu: MENUS, font: FONTS, text: TEXT_SIZES };

/** A full set of choices from whatever was saved. Anything unknown falls back to the default. */
export function resolveAppearance(saved) {
  const from = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const out = { ...DEFAULT_APPEARANCE };
  for (const [key, list] of Object.entries(CHOICES)) if (list.some((o) => o.id === from[key])) out[key] = from[key];
  if (typeof from.background === 'boolean') out.background = from.background;
  return out;
}

/** Every CSS variable a set of choices needs. */
export function appearanceVars(saved) {
  const chosen = resolveAppearance(saved);
  const pick = (key) => CHOICES[key].find((o) => o.id === chosen[key]);
  const [accent, menu, font] = [pick('accent'), pick('menu'), pick('font')];
  return {
    '--brand': channels(accent.main), '--brand-soft': channels(accent.soft), '--brand-bright': channels(accent.bright),
    '--dark-brand': channels(accent.bright), '--dark-brand-soft': channels(accent.dark),
    '--menu': channels(menu.main), '--menu-soft': channels(menu.soft),
    '--font-body': font.body, '--font-heading': font.heading,
  };
}

const KEY = 'nectaros:appearance';
/** The look last used on this device, so the app opens in it before you are signed in. */
export function savedAppearance() {
  try {
    return resolveAppearance(JSON.parse(localStorage.getItem(KEY) || 'null'));
  } catch {
    return resolveAppearance(null);
  }
}

const deviceDark = () => window.matchMedia('(prefers-color-scheme: dark)');
const paintMode = (mode) => {
  document.documentElement.dataset.theme = mode === 'dark' || (mode === 'device' && deviceDark().matches) ? 'dark' : 'light';
};
/** Follows the device when it changes, such as at sunset. Call once, when the app starts. */
export function followDevice() {
  deviceDark().addEventListener('change', () => applyAppearance(savedAppearance()));
}

/** Puts a look on the page and remembers it on this device. */
export function applyAppearance(saved) {
  const chosen = resolveAppearance(saved);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(appearanceVars(chosen))) root.style.setProperty(name, value);
  paintMode(chosen.mode);
  root.style.fontSize = TEXT_SIZES.find((o) => o.id === chosen.text).scale;
  const { web } = FONTS.find((o) => o.id === chosen.font);
  if (web && !document.querySelector(`link[data-font="${chosen.font}"]`)) {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${web}&display=swap` });
    link.dataset.font = chosen.font;
    document.head.append(link);
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', MENUS.find((o) => o.id === chosen.menu).main);
  try {
    localStorage.setItem(KEY, JSON.stringify(chosen));
  } catch { /* storage blocked: the look still applies until the app is closed */ }
  window.dispatchEvent(new Event('nectar:appearance'));
  return chosen;
}
