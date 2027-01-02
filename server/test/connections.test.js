// Settings › Connections, and the pages that wait under More until something arrives in them.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { setKey } from '../src/domain/hermes.js';

const TOKEN = 'test-connections-token';
let db, app, dir, owner;
let answers = true;
const get = async (url) => { const r = await app.inject({ url, headers: { authorization: `Bearer ${TOKEN}` } }); return { status: r.statusCode, body: JSON.parse(r.body) }; };
const states = async (q = '') => Object.fromEntries((await get(`/api/connections${q}`)).body.map((c) => [c.id, c]));

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'nectar-connections-'));
  db = await connectMemory();
  await migrate(db);
  const fetchImpl = async () => (answers ? new Response(JSON.stringify({ data: [{ id: 'nectaros' }] }), { status: 200 }) : new Response('{}', { status: 401 }));
  app = await buildApp({ db, attachmentsDir: dir, apiToken: TOKEN, fetchImpl, freeagent: null, agent: { env: { APP_SECRET: 'sample' } } });
  owner = (await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { email: 'owner@example.com', name: 'Sample Owner', password: 'sample-password-1' } })).json().token;
});
afterAll(async () => { await app?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

describe('Connections', () => {
  it('says what is not set up, without calling it a problem', async () => {
    const s = await states('?check=1');
    expect(Object.keys(await states('?service=freeagent'))).toEqual(['freeagent']);
    expect(Object.keys(s)).toEqual(['freeagent', 'email', 'whatsapp', 'google', 'drive', 'hermes', 'n8n', 'ai-calls', 'own-calls', 'telnyx-sms', 'companies-house', 'epc', 'backups', 'watch']);
    expect(new Set(Object.values(s).map((c) => c.state))).toEqual(new Set(['off']));
  });

  it('takes a Companies House key pasted in Settings, tries it, and never sends it back', async () => {
    const send = async (method, url, payload, token = owner) => { const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } }); return { status: r.statusCode, raw: r.body, body: r.body ? JSON.parse(r.body) : null }; };
    expect((await get('/api/companies-house/config')).body).toEqual({ available: false });
    expect((await send('PUT', '/api/companies-house/key', { key: 'two words' })).status).toBe(400);
    expect((await send('PUT', '/api/companies-house/key', { key: 'x' }, TOKEN)).status).toBe(403); // an automation key can't change keys
    const saved = await send('PUT', '/api/companies-house/key', { key: ' sample-ch-key ' });
    expect(saved.body).toEqual({ configured: true, source: 'settings' });
    expect(saved.raw + (await send('GET', '/api/companies-house/key')).raw).not.toContain('sample-ch-key');
    expect((await db.query("SELECT value FROM app_secrets WHERE name = 'companies-house:key'")).rows).toHaveLength(1);
    expect((await get('/api/companies-house/config')).body).toEqual({ available: true });
    expect((await send('POST', '/api/companies-house/key/check')).body.ok).toBe(true);
    expect((await states('?check=1'))['companies-house'].state).toBe('working');
    answers = false;
    expect((await states('?check=1'))['companies-house']).toMatchObject({ state: 'problem', detail: expect.stringContaining('refused') });
    answers = true;
    expect((await send('PUT', '/api/companies-house/key', { key: '' })).body).toEqual({ configured: false, source: null });
  });

  it('only says working when it answered or its last job went through', async () => {
    await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('hermes_chat', '1900-01-01', $1) ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ connections: [{ id: 'one', label: 'Home', url: 'http://hermes.example' }] })]);
    await setKey(db, 'one', 'sample-key');
    expect((await states()).hermes.state).toBe('ready');
    expect((await states('?check=1')).hermes).toMatchObject({ state: 'working', detail: '1 agent answers' });
    answers = false;
    expect((await states('?check=1')).hermes).toMatchObject({ state: 'problem' });
    answers = true;

    await db.query("INSERT INTO entities (id, name, kind) VALUES ('e1', 'Sample Homes Ltd', 'ltd_company')");
    await db.query("INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at, last_sync_at) VALUES ('e1', 'sandbox', 'x', 'x', now(), now())");
    expect((await states()).freeagent.state).toBe('working');
    await db.query("UPDATE freeagent_connections SET last_error = 'Sign in again'");
    expect((await states()).freeagent).toMatchObject({ state: 'problem', detail: 'Sample Homes Ltd: Sign in again' });
  });

  it('says when the last backup is late, and never sends a key', async () => {
    await db.query("INSERT INTO server_marks (name, at, detail) VALUES ('backup', now(), 'copied locked')");
    expect((await states()).backups.state).toBe('working');
    await db.query("UPDATE server_marks SET at = now() - interval '9 days' WHERE name = 'backup'");
    expect((await states()).backups).toMatchObject({ state: 'problem', detail: expect.stringContaining('9 days ago') });
    expect(JSON.stringify(await states('?check=1'))).not.toContain('sample-key');
  });
});

describe('Pages in use', () => {
  it('starts with none, and a page that has held something stays for good', async () => {
    expect((await get('/api/pages-in-use')).body).toEqual({ whatsapp: false, calls: false, scan: false, 'deal-inbox': false, outreach: false });
    await db.query("INSERT INTO outreach_campaigns (id, name) VALUES ('c1', 'Sample Street')");
    expect((await get('/api/pages-in-use')).body).toMatchObject({ outreach: true, scan: false });
    await db.query('DELETE FROM outreach_campaigns');
    expect((await get('/api/pages-in-use')).body.outreach).toBe(true);
  });
});

describe('Calls with one contact', () => {
  it('lists only theirs', async () => {
    await db.query("INSERT INTO contacts (id, name) VALUES ('p1', 'Priya Agent'), ('p2', 'Tom Sparks')");
    await db.query("INSERT INTO call_records (id, provider, status, direction, contact_id, provider_call_id) VALUES ('k1', 'mock', 'completed', 'inbound', 'p1', 'x1'), ('k2', 'mock', 'completed', 'inbound', 'p2', 'x2')");
    const { body } = await get('/api/calls?contact_id=p1');
    expect((body.rows || body.calls || body).map((c) => c.id)).toEqual(['k1']);
  });
});

describe('A note on a property', () => {
  it('goes in its log, and an empty one is refused', async () => {
    await db.query("INSERT INTO properties (id, entity_id, name) VALUES ('h1', 'e1', '12 Sample Street')");
    const add = (payload) => app.inject({ method: 'POST', url: '/api/properties/h1/log', payload, headers: { authorization: `Bearer ${TOKEN}` } });
    expect((await add({ text: ' ' })).statusCode).toBe(400);
    expect((await add({ text: 'Gutter needs clearing' })).statusCode).toBe(201);
    expect((await get('/api/properties/h1/log')).body).toMatchObject([{ entry_type: 'note', text: 'Gutter needs clearing' }]);
  });
});
