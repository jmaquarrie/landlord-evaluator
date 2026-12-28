import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { appEntries, purgeLogs, safePath } from '../src/domain/logs.js';

let db, app, owner, partner;
const call = async (method, url, payload, as = owner) => {
  const r = await app.inject({ method, url, payload, headers: as ? { authorization: `Bearer ${as}` } : {} });
  return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.body };
};
const logs = async (query = '') => (await call('GET', `/api/logs?${query}`)).body.items;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(join(tmpdir(), 'nectar-logs-')), logger: true, agent: { env: {}, notify: null } });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Sample Owner', password: 'long-enough-password' }, null)).body.token;
  const made = await call('POST', '/api/users', { email: 'partner@example.test', name: 'Partner', password: 'long-enough-password', role: 'member', access: [] });
  expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
  partner = (await call('POST', '/api/auth/login', { email: 'partner@example.test', password: 'long-enough-password' }, null)).body.token;
});
afterAll(() => app?.close());

describe('logs', () => {
  it('lists requests, saved changes and refusals, without what was typed', async () => {
    await call('POST', '/api/contacts', { name: 'Sam Private', phone: '07700 900123' });
    await call('GET', '/api/contacts/not-there?token=hush');
    const rows = await logs('source=server');
    const made = rows.find((r) => r.message === 'POST /api/contacts/' || r.message.startsWith('POST') && r.details.fieldsSent?.includes('phone'));
    expect(made).toMatchObject({ level: 'info', actor: expect.any(String), details: { status: 201, fieldsSent: ['name', 'phone'] } });
    expect(rows.find((r) => r.details.query)).toMatchObject({ level: 'warning', details: { status: 404, query: { token: '[hidden]' } } });
    const all = JSON.stringify(rows);
    for (const secret of ['Sam Private', 'long-enough-password', 'hush', owner]) expect(all).not.toContain(secret);
    expect((await logs('source=change')).some((r) => r.message.includes('contact'))).toBe(true);
    expect((await logs('level=problems')).every((r) => r.level !== 'info')).toBe(true);
    expect((await logs('q=not-there')).length).toBeGreaterThan(0);
  });

  it('takes entries from any signed-in browser, but only the owner can read them', async () => {
    expect((await call('POST', '/api/logs', { entries: [{ message: 'Pressed “Save”', actor: 'owner', details: { page: '#/tasks', password: 'x' } }] }, partner)).status).toBe(204);
    expect((await call('GET', '/api/logs', undefined, partner)).status).toBe(403);
    expect((await call('POST', '/api/logs', { entries: [] }, null)).status).toBe(401);
    const [row] = await logs('source=app');
    expect(row).toMatchObject({ message: 'Pressed “Save”', details: { page: '#/tasks', password: '[hidden]' } });
    expect(row.actor).not.toBe('owner');
  });

  it('notes calls to other services and errors in background jobs', async () => {
    const other = createServer((_, res) => { res.statusCode = 503; res.end(); });
    await new Promise((r) => other.listen(0, '127.0.0.1', r));
    const at = `http://127.0.0.1:${other.address().port}`;
    await (await fetch(`${at}/bot123:very-secret/send?key=hush`)).text();
    await new Promise((r) => other.close(r));
    await fetch(`${at}/gone`).catch(() => {});
    app.log.error(new Error('Job broke'));
    const out = await logs('source=service');
    // The port is random, so it can hold 503 too: the other call is told apart by its address.
    expect(out.find((r) => r.message.includes('503') && !r.message.includes('/gone'))).toMatchObject({ level: 'error', details: { status: 503 } });
    expect(out.find((r) => r.message.includes('/gone'))).toMatchObject({ level: 'error' });
    expect(JSON.stringify(out)).not.toMatch(/very-secret|hush/);
    expect((await logs('source=job')).find((r) => r.message === 'Job broke')).toMatchObject({ level: 'error', details: { stack: expect.stringContaining('Job broke') } });
  });

  it('shows and keeps only the last 24 hours, but keeps the permanent record of changes', async () => {
    await db.query("INSERT INTO app_logs (at, source, message) VALUES (now() - interval '25 hours', 'server', 'Old one'), (now() - interval '23 hours', 'server', 'Still here')");
    expect((await logs('limit=500')).map((r) => r.message)).not.toContain('Old one');
    const changes = (await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n;
    await purgeLogs(db);
    expect((await db.query("SELECT message FROM app_logs WHERE message IN ('Old one', 'Still here')")).rows).toEqual([{ message: 'Still here' }]);
    expect((await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n).toBe(changes);
  });

  it('pages without missing or repeating a line', async () => {
    const all = (await logs('limit=500')).filter((r) => r.source !== 'server').map((r) => r.id);
    const seen = [];
    let next;
    do {
      const { body } = await call('GET', `/api/logs?limit=3${next ? `&before=${encodeURIComponent(next)}` : ''}`);
      seen.push(...body.items.map((r) => r.id));
      next = body.next;
    } while (next);
    expect(new Set(seen).size).toBe(seen.length);
    expect(all.every((id) => seen.includes(id))).toBe(true);
  });

  it('tidies what a browser sends', () => {
    const now = Date.now();
    const [e] = appEntries({ entries: [{ message: 'x', at: '1999-01-01', level: 'bad', ms: 'a', details: { stack: 'y'.repeat(9000) } }, null, { message: 5 }] }, 'me', now);
    expect(e).toMatchObject({ at: new Date(now).toISOString(), level: 'info', ms: null, actor: 'me' });
    expect(e.details.stack).toHaveLength(4000);
    expect(safePath('/fcm/send/abcdefghijklmnopqrstuvwxyz?x=1')).toBe('/fcm/send/…');
  });
});
