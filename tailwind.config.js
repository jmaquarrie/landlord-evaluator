/** @type {import('tailwindcss').Config} */
// Design tokens inspired by ClickUp 3.0 on top of NectarOS brand palette (ink and orange).
export default {
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{js,jsx}'],
  },
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#11161C', soft: '#1A222B', muted: '#25303C' },
        // The key colour. `brand` is dark enough for text and links on white (5.2:1); `brand-bright`
        // is for fills such as main buttons, always with ink text (7.1:1). Good news stays emerald.
        // The values are in src/index.css and can be changed in Settings › Appearance (src/lib/appearance.js).
        brand: { DEFAULT: 'rgb(var(--brand) / <alpha-value>)', soft: 'rgb(var(--brand-soft) / <alpha-value>)', bright: 'rgb(var(--brand-bright) / <alpha-value>)' },
        menu: { DEFAULT: 'rgb(var(--menu) / <alpha-value>)', soft: 'rgb(var(--menu-soft) / <alpha-value>)' },
        paper: '#F7F8FA',
        line: '#E6EAF0',
        muted: '#64707D',
      },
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
        card: '0 1px 2px rgba(17, 22, 28, 0.04)',
        'card-hover': '0 4px 12px rgba(17, 22, 28, 0.08)',
        float: '0 10px 30px rgba(17, 22, 28, 0.12)',
      },
    },
  },
  plugins: [],
};
