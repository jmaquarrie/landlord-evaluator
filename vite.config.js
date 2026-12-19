import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // `npm run dev` + `npm run server`: set Server address to "same-origin" in Assumptions.
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
      '/webhooks': 'http://localhost:8787',
      '/dev': 'http://localhost:8787',
    },
  },
});
