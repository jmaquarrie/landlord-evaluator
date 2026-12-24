import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { runMailWorkflows, saveN8n } from '../src/domain/n8nMail.js';

let db, app, token, n8n, base, dir;
let flows, calls, fail;
const node = (type, x = {}) => ({ type: `n8n-nodes-base.${type}`, parameters: {}, ...x });
const post = node('httpRequest', { parameters: { url: 'http://app/api/email/n8n-ingest' } });
const api = async (method, url, payload, auth = token) => {
  const res = await app.inject({ method, url, payload, headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null, raw: res.body };
};

beforeAll(async () => {
  // Stands in for n8n's public API.
  n8n = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      const send = (code, out) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); };
      if (req.headers['x-n8n-api-key'] !== 'sample-key') return send(401, {});
      const url = new URL(req.url, 'http://x');
      if (req.method === 'GET') return send(200, { data: flows.filter((f) => f.active), nextCursor: null });
      const [, , , , id, action] = url.pathname.split('/');
      calls.push([action, id, body ? JSON.parse(body) : null]);
      if (fail?.(action, id)) return send(fail(action, id), {});
      const flow = flows.find((f) => f.id === id);
      flow.active = action === 'activate';
      return send(200, flow);
    });
  });
  await new Promise((r) => { n8n.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${n8n.address().port}`;
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'enh-'));
  app = await buildApp({ db, attachmentsDir: dir, freeagent: null, runRecipes: false, apiToken: 'automation', agent: { askAi: null, notify: null, env: {} } });
  token = (await api('POST', '/api/auth/setup', { email: 'owner@example.com', name: 'Sample Owner', password: 'sample-password-1' }, null)).body.token;
});
afterAll(async () => { await app.close(); await db.close(); n8n.close(); await rm(dir, { recursive: true, force: true }); });
beforeEach(() => {
  calls = [];
  fail = null;
  flows = [
    { id: '1', name: 'Inbox', active: true, activeVersionId: 'v7', nodes: [node('emailReadImap'), post] },
    { id: '2', name: 'Gmail', active: true, nodes: [node('gmailTrigger'), post] },
    { id: '3', name: 'Calendar', active: true, nodes: [node('scheduleTrigger'), post] },
    { id: '4', name: 'Other inbox', active: true, nodes: [node('emailReadImap')] },
    { id: '5', name: 'Off', active: false, nodes: [node('emailReadImap'), post] },
  ];
});

describe('Email sync through n8n (F-492)', () => {
  it('keeps the key to itself, and only a signed-in owner can change it or sync', async () => {
    expect((await api('POST', '/api/email/sync/n8n', {})).body.error).toContain('Settings › Workflows');
    const saved = await api('PUT', '/api/hermes/n8n', { url: base, key: 'sample-key' });
    expect(saved.body).toEqual({ configured: true, url: `${base}/`, unreadable: false });
    expect((await api('GET', '/api/hermes/n8n')).raw).not.toContain('sample-key');
    const { rows } = await db.query("SELECT after FROM audit_log WHERE record_id = 'n8n_api'");
    expect(JSON.stringify(rows)).not.toContain('sample-key');
    for (const [m, u] of [['PUT', '/api/hermes/n8n'], ['POST', '/api/hermes/n8n/check'], ['POST', '/api/email/sync/n8n']]) {
      expect((await api(m, u, {}, 'automation')).status).toBe(403);
    }
    expect((await api('PUT', '/api/hermes/n8n', { url: 'ftp://n8n', key: 'x' })).status).toBe(400);
  });

  it('restarts only the mail workflows that are on, at the version that was running', async () => {
    const out = await api('POST', '/api/email/sync/n8n', {});
    expect(out.body).toEqual({ workflows: ['Inbox', 'Gmail'] });
    expect(calls).toEqual([['deactivate', '1', null], ['activate', '1', { versionId: 'v7' }], ['deactivate', '2', null], ['activate', '2', null]]);
    expect(flows.map((f) => f.active)).toEqual([true, true, true, true, false]);
  });

  it('says when one could not be switched back on, and puts it right next time', async () => {
    fail = (action, id) => action === 'activate' && id === '1' && 500;
    await expect(runMailWorkflows(db, 'owner')).rejects.toThrow('“Inbox”');
    expect(flows[0].active).toBe(false);
    expect(flows[1].active).toBe(true);
    fail = null;
    expect((await runMailWorkflows(db, 'owner')).workflows).toEqual(['Inbox', 'Gmail']);
    expect(flows[0].active).toBe(true);
    expect((await db.query("SELECT 1 FROM app_secrets WHERE name = 'n8n:left-off'")).rows).toEqual([]);
  }, 15000);

  it('explains a wrong key and nothing to run', async () => {
    flows = [];
    expect((await api('POST', '/api/hermes/n8n/check', {})).body).toMatchObject({ ok: false });
    await saveN8n(db, { url: base, key: 'wrong' }, 'owner');
    expect((await api('POST', '/api/hermes/n8n/check', {})).body.message).toContain('refused the key');
  });
});

describe('opportunities found together (F-490)', () => {
  const add = (id, run, at, status = 'new') => db.query(
    "INSERT INTO deal_candidates (id, listing_keys, listing, matches, status, found_run, first_seen_at) VALUES ($1, $2, $3, '{\"s1\":{}}', $4, $5, $6)",
    [id, [id], JSON.stringify({ address: `${id} Sample Street`, askingPrice: 90000 }), status, run, at]);
  const bell = async () => (await api('GET', '/api/notifications')).body.items.filter((i) => i.type === 'opportunity_new');
  beforeAll(async () => {
    await db.query("INSERT INTO deal_searches (id, config) VALUES ('s1', '{\"name\":\"Terraces\"}')");
    for (const r of ['r1', 'r2']) await db.query("INSERT INTO deal_search_runs (id, search_id, version, trigger_type, actor, status) VALUES ($1, 's1', 1, 'manual', 'owner', 'complete')", [r]);
    for (const id of ['a', 'b', 'c']) await add(id, 'r1', '2026-12-20T09:00:00Z');
    await add('d', 'r2', '2026-12-21T09:00:00Z');
    await add('e', null, '2026-12-19T09:00:00Z');
    await add('f', null, '2026-12-19T09:00:00Z');
  });

  it('gives one notification to each run, and one listing its own', async () => {
    const items = await bell();
    expect(items.map((i) => i.title)).toEqual(['d Sample Street', '3 properties found', 'e Sample Street', 'f Sample Street']);
    expect(items[1]).toMatchObject({ subtitle: 'Terraces', href: '#/deal-inbox?run=r1' });
    expect(items[0].subtitle).toContain('£90,000');
  });

  it('opens on just that run, and clears only that run', async () => {
    const page = (await api('GET', '/api/research/inbox?run=r1')).body;
    expect(page.items.map((i) => i.id).sort()).toEqual(['a', 'b', 'c']);
    expect(page).toMatchObject({ counts: { new: 3 }, run: { name: 'Terraces' } });
    await api('POST', '/api/notifications/dismiss', { item_key: 'opportunity_run:r1' });
    await db.query("UPDATE deal_candidates SET status = 'shortlisted' WHERE id IN ('a', 'b')");
    expect((await bell()).map((i) => i.record_id)).toEqual(['d', 'e', 'f']);
    await db.query("UPDATE deal_candidates SET status = 'new' WHERE id IN ('a', 'b')");
    expect((await api('POST', '/api/research/inbox/dismiss-all', { run: 'r1' })).body.dismissedCount).toBe(3);
    expect((await api('GET', '/api/research/inbox')).body.counts.new).toBe(3);
  });
});
