/** @type {import('tailwindcss').Config} */
// Design tokens from docs/ui/README.md.
export default {
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{js,jsx}'],
  },
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#0F1A16', soft: '#1E2A25' },
        lime: { DEFAULT: '#D4F24A', soft: '#F1FAC4' },
        teal: { DEFAULT: '#0B7A5E', soft: '#E3F2EC' },
        paper: '#F3F2EC',
        line: '#E7E5DD',
        muted: '#5B6660',
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'Geist', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['Geist', 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
