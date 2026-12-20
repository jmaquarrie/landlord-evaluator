/** @type {import('tailwindcss').Config} */
// Design tokens inspired by ClickUp 3.0 on top of NectarOS brand palette (ink, lime, teal).
export default {
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{js,jsx}'],
  },
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#11161C', soft: '#1A222B', muted: '#25303C' },
        lime: { DEFAULT: '#C2F23C', soft: '#EEFBC8' },
        teal: { DEFAULT: '#0F8A6C', soft: '#E6F6F1' },
        paper: '#F7F8FA',
        line: '#E6EAF0',
        muted: '#64707D',
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'Geist', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['Geist', 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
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
