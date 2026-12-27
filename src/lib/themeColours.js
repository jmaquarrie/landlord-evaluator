// The app's own colours in light and dark. tailwind.config.js turns these into CSS variables, and dark
// mode swaps the values, so screens name a colour once and never ask which mode is on.
import tailwind from 'tailwindcss/colors.js';

export const LIGHT = {
  ink: '#11161C', // text
  paper: '#F7F8FA', // the page, and hover
  surface: '#FFFFFF', // cards, fields, menus; also text on a `brand` fill
  elevated: '#FFFFFF', // floating dialogs, popovers, drawers, toasts
  line: '#E6EAF0',
  muted: '#64707D',
  solid: '#11161C', // dark boxes with white text: tooltips, your own messages, the Ask button
  'solid-soft': '#1A222B',
  'chart-in': '#0B7A5E', 'chart-out': '#C2410C',
  'chart-1': '#C2410C', 'chart-2': '#2F6FB3', 'chart-3': '#0F8A6C', 'chart-4': '#8B5CF6', 'chart-5': '#B7791F', 'chart-6': '#0891B2',
  'chart-7': '#DB2777', 'chart-8': '#4D7C0F', 'chart-9': '#64748B', 'chart-10': '#EF4444', 'chart-11': '#15221D', 'chart-12': '#A855F7',
};

export const DARK = {
  ink: '#E8ECF0',
  paper: '#0E1318',
  surface: '#171D25',
  elevated: '#1E2631',
  line: '#2B3541',
  muted: '#9CA8B5',
  solid: '#33404F',
  'solid-soft': '#3E4D5E',
  'chart-in': '#1FA37F', 'chart-out': '#E8602C',
  'chart-1': '#E8602C', 'chart-2': '#4A8FDB', 'chart-3': '#1FA37F', 'chart-4': '#9A78F5', 'chart-5': '#C08A2E', 'chart-6': '#1BA0C4',
  'chart-7': '#E0559A', 'chart-8': '#6E9A2B', 'chart-9': '#7F8DA3', 'chart-10': '#EF5350', 'chart-11': '#C9D3DD', 'chart-12': '#B66DF5',
};

/** Tailwind's own hues that the app uses for status. In dark mode the ends swap: a pale tint becomes a
 *  deep one and dark text becomes light. 400 to 600 stay, because they are fills with white on them. */
export const HUES = ['amber', 'rose', 'emerald', 'sky', 'slate', 'indigo', 'violet', 'purple', 'orange', 'stone'];
const SWAP = { 50: 950, 100: 900, 200: 800, 300: 700, 700: 300, 800: 200, 900: 100, 950: 50 };

/** Half way between two colours. Deep tints are mixed with the card colour, or a large box shouts. */
const half = (a, b) => `#${[1, 3, 5].map((i) => Math.round((parseInt(a.slice(i, i + 2), 16) + parseInt(b.slice(i, i + 2), 16)) / 2).toString(16).padStart(2, '0')).join('')}`;

for (const hue of HUES) {
  for (const [shade, other] of Object.entries(SWAP)) {
    LIGHT[`${hue}-${shade}`] = tailwind[hue][shade];
    DARK[`${hue}-${shade}`] = other >= 800 ? half(tailwind[hue][other], DARK.surface) : tailwind[hue][other];
  }
}

// Slate is the neutral status (To do, Lead), so its tints step up from the card, not towards black.
Object.assign(DARK, { 'slate-50': '#1D252F', 'slate-100': '#29333F', 'slate-200': '#3A4653' });

/** "#C2410C" as "194 65 12", the form Tailwind needs to mix in transparency. */
export const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');

export const cssVars = (set) => Object.fromEntries(Object.entries(set).map(([name, hex]) => [`--${name}`, channels(hex)]));

/** For Tailwind: every name as a colour that can take a transparency, with hues grouped by shade. */
export function tailwindColours() {
  const use = (name) => `rgb(var(--${name}) / <alpha-value>)`;
  const out = {};
  for (const name of Object.keys(LIGHT)) {
    const [hue, shade] = name.split('-');
    if (HUES.includes(hue)) (out[hue] ||= { ...tailwind[hue] })[shade] = use(name);
    else out[name] = use(name);
  }
  return out;
}
