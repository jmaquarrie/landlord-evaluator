/** @type {import('tailwindcss').Config} */
import plugin from 'tailwindcss/plugin.js';
import { DARK, LIGHT, cssVars, tailwindColours } from './src/lib/themeColours.js';

// Design tokens inspired by ClickUp 3.0 on top of NectarOS brand palette (ink and orange).
export default {
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{js,jsx}'],
  },
  theme: {
    extend: {
      colors: {
        // ink, paper, surface, line, muted, solid and the status hues: src/lib/themeColours.js, light and dark.
        ...tailwindColours(),
        scrim: '#080B0E', // behind a dialog
        onbright: '#11161C', // text on `brand-bright`, in both modes
        // The key colour. `brand` is dark enough for text and links on white (5.2:1); `brand-bright`
        // is for fills such as main buttons, always with ink text (7.1:1). Good news stays emerald.
        // The values are in src/index.css and can be changed in Settings › Appearance (src/lib/appearance.js).
        brand: { DEFAULT: 'rgb(var(--brand) / <alpha-value>)', soft: 'rgb(var(--brand-soft) / <alpha-value>)', bright: 'rgb(var(--brand-bright) / <alpha-value>)' },
        menu: { DEFAULT: 'rgb(var(--menu) / <alpha-value>)', soft: 'rgb(var(--menu-soft) / <alpha-value>)' },
      },
      borderColor: { DEFAULT: 'rgb(var(--line))' },
      fontFamily: {
        display: 'var(--font-heading)',
        sans: 'var(--font-body)',
      },
      // The whole text scale: 11, 12, 13.5, 16, 18, 20, 24. Nothing smaller, nothing in between.
      // In rem, so the text size in Settings › Appearance moves all of it together.
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1.375' }],
        sm: ['0.84375rem', { lineHeight: '1.4' }],
      },
      boxShadow: {
        card: '0 1px 2px rgba(17, 22, 28, 0.05), 0 0 0 1px rgba(17, 22, 28, 0.02)',
        'card-hover': '0 6px 16px -4px rgba(17, 22, 28, 0.10), 0 2px 4px rgba(17, 22, 28, 0.04)',
        float: '0 16px 40px -8px rgba(17, 22, 28, 0.16), 0 4px 12px -2px rgba(17, 22, 28, 0.06)',
      },
    },
  },
  plugins: [
    plugin(({ addBase }) => addBase({
      ':root': cssVars(LIGHT),
      // Only on screen, so paper always comes out light. The key colour is set on the page itself by
      // src/lib/appearance.js, which is why its dark values have to be marked important.
      '@media screen': {
        ':root[data-theme="dark"]': {
          ...cssVars(DARK),
          'color-scheme': 'dark',
          '--brand': 'var(--dark-brand) !important',
          '--brand-soft': 'var(--dark-brand-soft) !important',
        },
      },
    })),
  ],
};
