// The app's own colours in light and dark. tailwind.config.js turns these into CSS variables, and dark
// mode swaps the values, so screens name a colour once and never ask which mode is on.
import tailwind from 'tailwindcss/colors.js';

export const LIGHT = {
  ink: '#1B1D21', // text
  paper: '#F5F6F7', // hover, and a quiet tint. The page itself is `surface`
  surface: '#FFFFFF', // the page, cards and fields; also text on a `brand` fill
  elevated: '#FFFFFF', // floating dialogs, popovers, drawers, toasts
  line: '#ECEDF0',
  edge: '#DADDE2', // round a button or a field, a little stronger than `line`
  muted: '#626771',
  solid: '#1B1D21', // dark boxes with white text: tooltips, your own messages, the Ask button
  'solid-soft': '#33363C',
  'chart-in': '#1F6FD0', 'chart-out': '#E0622F',
  'chart-1': '#1F6FD0', 'chart-2': '#E0622F', 'chart-3': '#0F8A6C', 'chart-4': '#8B5CF6', 'chart-5': '#B7791F', 'chart-6': '#0891B2',
  'chart-7': '#DB2777', 'chart-8': '#4D7C0F', 'chart-9': '#64748B', 'chart-10': '#EF4444', 'chart-11': '#15221D', 'chart-12': '#A855F7',
  'status-good': '#059669', 'status-good-soft': '#ECFDF5', 'status-good-ink': '#047857',
  'status-warn': '#D97706', 'status-warn-soft': '#FFFBEB', 'status-warn-ink': '#B45309',
  'status-bad': '#E11D48', 'status-bad-soft': '#FFF1F2', 'status-bad-ink': '#BE123C',
  'status-info': '#0284C7', 'status-info-soft': '#F0F9FF', 'status-info-ink': '#0369A1',
};

export const DARK = {
  ink: '#EEEFF1',
  paper: '#212429',
  surface: '#15171A',
  elevated: '#1C1F23',
  line: '#272A2F',
  edge: '#383C43',
  muted: '#9A9FA8',
  solid: '#3A3E46',
  'solid-soft': '#474C55',
  'chart-in': '#5B9BEA', 'chart-out': '#F0845A',
  'chart-1': '#5B9BEA', 'chart-2': '#F0845A', 'chart-3': '#1FA37F', 'chart-4': '#9A78F5', 'chart-5': '#C08A2E', 'chart-6': '#1BA0C4',
  'chart-7': '#E0559A', 'chart-8': '#6E9A2B', 'chart-9': '#7F8DA3', 'chart-10': '#EF5350', 'chart-11': '#C9D3DD', 'chart-12': '#B66DF5',
  'status-good': '#10B981', 'status-good-soft': '#0C2A22', 'status-good-ink': '#6EE7B7',
  'status-warn': '#F59E0B', 'status-warn-soft': '#2C210E', 'status-warn-ink': '#FCD34D',
  'status-bad': '#F43F5E', 'status-bad-soft': '#31121B', 'status-bad-ink': '#FDA4AF',
  'status-info': '#38BDF8', 'status-info-soft': '#102536', 'status-info-ink': '#7DD3FC',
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
Object.assign(DARK, { 'slate-50': '#212429', 'slate-100': '#2B2E34', 'slate-200': '#3C4048' });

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
