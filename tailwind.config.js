/** @type {import('tailwindcss').Config} */
// Keep legacy utility names as aliases for bright actions and darker accessible links.
export default {
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{js,jsx}'],
  },
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#252931', soft: '#333842', muted: '#414853' },
        lime: { DEFAULT: '#FF865C', soft: '#FFE2D3' },
        teal: { DEFAULT: '#AB390F', soft: '#FFF0E9' },
        paper: '#F5F7FA',
        line: '#E6EAF0',
        muted: '#5D6877',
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
