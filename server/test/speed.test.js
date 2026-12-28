// Response compression and browser caching for the built app.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gunzipSync } from 'node:zlib';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let app;
const js = `export const big = ${JSON.stringify('x'.repeat(5000))};`;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  const dist = await mkdtemp(path.join(tmpdir(), 'dist-'));
  await mkdir(path.join(dist, 'assets'));
  await mkdir(path.join(dist, 'fonts'));
  await writeFile(path.join(dist, 'index.html'), '<!doctype html><title>NectarOS</title>');
  await writeFile(path.join(dist, 'fonts', 'geist-latin.woff2'), 'woff2');
  await writeFile(path.join(dist, 'assets', 'index-abc123.js'), js);
  await writeFile(path.join(dist, 'assets', 'index-abc123.js.br'), brotliCompressSync(js));
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), staticDir: dist });
  for (let i = 0; i < 40; i++) {
    await app.inject({ method: 'POST', url: '/api/contacts', payload: { name: `Sample contact ${i}`, email: `c${i}@example.com` } });
  }
});

afterAll(async () => {
  await app.close();
  await db.close();
});

describe('speed', () => {
  it('lets browsers keep hashed build files and serves the brotli copy', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/index-abc123.js', headers: { 'accept-encoding': 'br, gzip' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['content-encoding']).toBe('br');
    expect(brotliDecompressSync(res.rawPayload).toString()).toBe(js);
  });

  it('lets browsers keep font files immutably', async () => {
    const res = await app.inject({ method: 'GET', url: '/fonts/geist-latin.woff2' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('checks the page itself on every visit so a new release shows straight away', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('compresses API lists', async () => {
    const plain = await app.inject({ method: 'GET', url: '/api/contacts' });
    const gz = await app.inject({ method: 'GET', url: '/api/contacts', headers: { 'accept-encoding': 'gzip' } });
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gz.rawPayload.length).toBeLessThan(plain.rawPayload.length / 2);
    expect(JSON.parse(gunzipSync(gz.rawPayload).toString())).toHaveLength(40);
  });
});
