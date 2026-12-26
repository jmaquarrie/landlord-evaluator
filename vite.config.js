import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { settingsIndex } from './scripts/settings-index.mjs';
import { brotliCompress, gzip, constants as zlib } from 'node:zlib';
import { promisify } from 'node:util';
import os from 'node:os';

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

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
      const names = (await readdir(outDir, { recursive: true }))
        .filter((name) => /\.(js|css|html|svg|json|webmanifest|txt|map)$/.test(name));
      const concurrency = Math.max(2, Math.min(8, os.availableParallelism?.() || 4));
      let next = 0;
      const worker = async () => {
        while (next < names.length) {
          const name = names[next++];
          const file = path.join(outDir, name);
          const buf = await readFile(file);
          if (buf.length < 1024) continue;
          const [br, gz] = await Promise.all([
            brotliAsync(buf, { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: buf.length } }),
            gzipAsync(buf, { level: 9 }),
          ]);
          await Promise.all([
            writeFile(`${file}.br`, br),
            writeFile(`${file}.gz`, gz),
          ]);
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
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
