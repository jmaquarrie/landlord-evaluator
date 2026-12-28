// How the app looks to you: key colour, menu colour, font, text size and what is behind the page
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

/** `match` follows the page: light with light, dark with dark. The rest are dark in both, with white words. */
export const MENUS = [
  { id: 'match', label: 'Match the page', main: '#FAFAFB', soft: '#ECEDF0', ink: '#1B1D21', dark: { main: '#101214', soft: '#212429' } },
  { id: 'ink', label: 'Ink', main: '#11161C', soft: '#1A222B' },
  { id: 'navy', label: 'Navy', main: '#0F1E3D', soft: '#1A2C52' },
  { id: 'forest', label: 'Forest', main: '#10261F', soft: '#1B372E' },
  { id: 'plum', label: 'Plum', main: '#3A1549', soft: '#4D2460' }, // the logo's background
  { id: 'slate', label: 'Slate', main: '#334155', soft: '#41506A' },
];

/** Ready-made pairs of key and menu colour. Nothing extra is saved: a scheme is on when both its colours are. */
export const SCHEMES = [
  { id: 'light', label: 'Clean', accent: 'orange', menu: 'match' },
  { id: 'classic', label: 'Classic', accent: 'orange', menu: 'ink' },
  { id: 'plum', label: 'Plum', accent: 'plum', menu: 'plum' },
];
export const schemeOf = (look) => SCHEMES.find((s) => s.accent === look.accent && s.menu === look.menu)?.id ?? null;

/** What is behind the cards (F-393). One colour, or several for a gradient from top left to bottom right.
 *  Pale in light and deep in dark, so headings and help text sitting straight on it stay readable. */
export const PAGES = [
  { id: 'plain', label: 'Plain', light: [], dark: [] },
  { id: 'white', label: 'White', light: ['#FFFFFF'], dark: ['#07090C'] },
  { id: 'sand', label: 'Sand', light: ['#FBF5EA'], dark: ['#1C1710'] },
  { id: 'sky', label: 'Sky', light: ['#EDF5FF'], dark: ['#0D1826'] },
  { id: 'mint', label: 'Mint', light: ['#EBF9F3'], dark: ['#0C1C17'] },
  { id: 'lilac', label: 'Lilac', light: ['#F6F0FD'], dark: ['#1A1326'] },
  { id: 'sunrise', label: 'Sunrise', light: ['#FFF5E8', '#FFF2F6', '#F6F4FF'], dark: ['#24170E', '#23121B', '#161326'] },
  { id: 'ocean', label: 'Ocean', light: ['#EAF8FC', '#EDF5FF', '#F4F3FF'], dark: ['#0A1E24', '#0D1828', '#15132A'] },
  { id: 'meadow', label: 'Meadow', light: ['#F6F9E6', '#EBF9F3', '#EAF8FC'], dark: ['#181C0B', '#0B1D16', '#0A1B21'] },
  { id: 'dusk', label: 'Dusk', light: ['#F1F5FF', '#FAF3FD', '#FFF3F5'], dark: ['#10142A', '#1F1230', '#29121C'] },
];
/** The CSS picture for a background. Always a gradient, so one colour and several work the same way. */
export const pageImage = (stops) => (stops.length ? `linear-gradient(135deg, ${[...stops, ...(stops.length < 2 ? stops : [])].join(', ')})` : 'none');

/** The picture over the page background (F-361 and seven more). `fps` is how often a moving one is redrawn, 0 for one that is still.
 *  `fill` is the strongest its filled areas get, in light and dark, and what they are filled with. A test checks help text
 *  stays readable on them. The drawings are in src/components/backgroundScenes.js. */
export const PATTERNS = [
  { id: 'data', label: 'Data', fps: 30 },
  { id: 'skyline', label: 'Skyline', fps: 12, fill: { with: 'ink', light: 0.065, dark: 0.07 } },
  { id: 'blueprint', label: 'Blueprint', fps: 20 },
  { id: 'aurora', label: 'Aurora', fps: 12, fill: { with: 'aurora', light: 0.16, dark: 0.11 } },
  { id: 'contours', label: 'Contours', fps: 12 },
  { id: 'hexagons', label: 'Hexagons', fps: 20, fill: { with: 'brand', light: 0.08, dark: 0.13 } },
  { id: 'streets', label: 'Street map', fps: 0, fill: { with: 'brand', light: 0.06, dark: 0.08 } },
  { id: 'paper', label: 'Paper grain', fps: 0, fill: { with: 'warm', light: 0.05, dark: 0.04 } },
];
/** Aurora keeps its own two colours, whatever the key colour. */
export const AURORA = { light: { plum: '#DB93EA', lime: '#B5E61D' }, dark: { plum: '#B04CC8', lime: '#7FA61A' } };
export const WARM = '#C98A2B';
/** Help text in light mode while a picture with filled areas is on: a little darker than usual, to stay readable on them. */
export const MUTED_ON_FILL = '#56616D';

const FALLBACK = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
/** `web` is what to ask Google Fonts for; the standard pair is already in index.html. */
export const FONTS = [
  { id: 'standard', label: 'Standard', body: `Geist, Inter, ${FALLBACK}`, heading: `Geist, Inter, ${FALLBACK}` },
  { id: 'character', label: 'Headings with character', body: `Geist, Inter, ${FALLBACK}`, heading: `"Bricolage Grotesque", Geist, ${FALLBACK}` },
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

/** The look saved choices belong to. When it changes, what sets the whole page's feel starts afresh once: menu colour, font,
 *  background and pattern. Light or dark, key colour and text size are kept (27 December, decision 202). */
export const LOOK = 'clean';
export const DEFAULT_APPEARANCE = { mode: 'light', accent: 'orange', menu: 'match', font: 'standard', text: 'standard', page: 'plain', pattern: 'data', background: false, motion: false, look: LOOK };
const CHOICES = { mode: MODES, accent: ACCENTS, menu: MENUS, font: FONTS, text: TEXT_SIZES, page: PAGES, pattern: PATTERNS };

/** A full set of choices from whatever was saved. Anything unknown falls back to the default. */
export function resolveAppearance(saved) {
  let from = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  if (from.look !== LOOK) from = { mode: from.mode, accent: from.accent, text: from.text, motion: from.motion };
  const out = { ...DEFAULT_APPEARANCE };
  for (const [key, list] of Object.entries(CHOICES)) if (list.some((o) => o.id === from[key])) out[key] = from[key];
  // `background`: whether the pattern shows at all. `motion`: show the moving background even on a device set to reduce motion.
  for (const key of ['background', 'motion']) if (typeof from[key] === 'boolean') out[key] = from[key];
  return out;
}

const menuVars = (name, menu, key) => ({ [name]: channels(menu.main), [`${name}-soft`]: channels(menu.soft), [`${name}-ink`]: channels(menu.ink || '#FFFFFF'), [`${name}-key`]: channels(key) });

/** Every CSS variable a set of choices needs. */
export function appearanceVars(saved) {
  const chosen = resolveAppearance(saved);
  const pick = (key) => CHOICES[key].find((o) => o.id === chosen[key]);
  const [accent, menu, font, page] = [pick('accent'), pick('menu'), pick('font'), pick('page')];
  return {
    '--brand': channels(accent.main), '--brand-soft': channels(accent.soft), '--brand-bright': channels(accent.bright),
    '--dark-brand': channels(accent.bright), '--dark-brand-soft': channels(accent.dark),
    ...menuVars('--menu', menu, menu.ink ? accent.main : accent.bright), ...menuVars('--dark-menu', { ...menu, ...menu.dark, ink: undefined }, accent.bright),
    '--font-body': font.body, '--font-heading': font.heading,
    '--page': pageImage(page.light), '--dark-page': pageImage(page.dark),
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
  const filled = chosen.background && PATTERNS.find((o) => o.id === chosen.pattern).fill;
  if (filled && root.dataset.theme === 'light') root.style.setProperty('--muted', channels(MUTED_ON_FILL));
  else root.style.removeProperty('--muted');
  root.style.fontSize = TEXT_SIZES.find((o) => o.id === chosen.text).scale;
  const { web } = FONTS.find((o) => o.id === chosen.font);
  if (web && !document.querySelector(`link[data-font="${chosen.font}"]`)) {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?family=${web}&display=swap` });
    link.dataset.font = chosen.font;
    document.head.append(link);
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ((menu) => (root.dataset.theme === 'dark' && menu.dark ? menu.dark : menu).main)(MENUS.find((o) => o.id === chosen.menu)));
  try {
    localStorage.setItem(KEY, JSON.stringify(chosen));
  } catch { /* storage blocked: the look still applies until the app is closed */ }
  window.dispatchEvent(new Event('nectar:appearance'));
  return chosen;
}
