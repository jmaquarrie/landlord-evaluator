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
        ink: { DEFAULT: '#11161C', soft: '#1C242D', muted: '#26303B' },
        lime: { DEFAULT: '#D4F24A', soft: '#F1FAC4' },
        teal: { DEFAULT: '#0B7A5E', soft: '#E3F2EC' },
        paper: '#F6F7F9',
        line: '#E5E8EE',
        muted: '#5D6773',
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
