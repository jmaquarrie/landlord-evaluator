import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { settingsIndex } from './scripts/settings-index.mjs';
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib';

const { version: APP_VERSION } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Writes .br and .gz copies of the built text files so the server can send them as they are
// (@fastify/static preCompressed) instead of compressing on every request.
function precompress() {
  let outDir = 'dist';
  return {
    name: 'nectaros-precompress',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      for (const name of await readdir(outDir, { recursive: true })) {
        const file = path.join(outDir, name);
        if (!/\.(js|css|html|svg|json|webmanifest|txt|map)$/.test(file)) continue;
        const buf = await readFile(file);
        if (buf.length < 1024) continue;
        await writeFile(`${file}.br`, brotliCompressSync(buf, { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: buf.length } }));
        await writeFile(`${file}.gz`, gzipSync(buf, { level: 9 }));
      }
    },
  };
}

// `virtual:settings-index`: the wording of every settings page, for the search in the Settings menu.
function settingsSearch() {
  const id = '\0virtual:settings-index';
  let root;
  return {
    name: 'nectaros-settings-index',
    configResolved(config) { root = config.root; },
    resolveId: (name) => (name === 'virtual:settings-index' ? id : undefined),
    load(name) {
      if (name !== id) return undefined;
      const { entries, files } = settingsIndex(root);
      files.forEach((file) => this.addWatchFile(file));
      return `export default ${JSON.stringify(entries)};`;
    },
  };
}

export default defineConfig({
  plugins: [react(), precompress(), settingsSearch()],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-vendor';
          if (/node_modules\/(recharts|d3-|victory-vendor)/.test(id)) return 'charts-vendor';
          if (/node_modules\/leaflet\//.test(id)) return 'map-vendor';
          return undefined;
        },
      },
    },
  },
  // Each server test file starts its own database, so a busy machine needs more than the default 5s.
  test: { testTimeout: 20000, hookTimeout: 30000 },
  // `npm run dev` + `npm run server`: set Server address to "same-origin" in Assumptions.
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
      '/webhooks': 'http://localhost:8787',
      '/dev': 'http://localhost:8787',
    },
  },
});
