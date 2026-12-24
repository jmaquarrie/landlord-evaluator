// F-458 to F-469: the EPC key in Settings, contact field history, rent estimates, decisions that show their run,
// and the log of a property search run.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { runLogger } from '../src/domain/researchLog.js';

process.env.APP_SECRET ||= 'sample-app-secret';
let db, app, dir, token, epcAnswer;
const asked = [];
const KEY = 'sample-epc-key-0001';
const fetchImpl = async (url, options) => {
  const u = new URL(url);
  if (u.hostname.includes('energy-performance')) {
    asked.push(options.headers.authorization);
    return epcAnswer();
  }
  if (u.hostname === 'hermes.test' && u.pathname.endsWith('/chat/completions')) return new Response('Upstream said no. key=hermes-secret-1', { status: 500, headers: { 'content-type': 'text/plain' } });
  if (u.hostname === 'api.postcodes.io') return Response.json({ result: { longitude: -2, latitude: 53, country: 'England' } });
  return new Response(null, { status: 404 });
};
const api = async (method, url, payload, auth = token) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${auth}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null, raw: res.body };
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'enh-'));
  app = await buildApp({ db, attachmentsDir: dir, fetchImpl, freeagent: null, apiToken: 'automation-secret',
    agent: { askAi: null, notify: null, env: { EPC_API_KEY: 'server-key', HERMES_URL: 'https://hermes.test/v1', HERMES_KEY: 'hermes-secret-1' } } });
  token = (await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { email: 'owner@example.com', name: 'Sample Owner', password: 'sample-password-1' } })).json().token;
});
afterAll(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });

describe('EPC key in Settings', () => {
  it('is saved sealed, wins over the server’s own and is never given back', async () => {
    const saved = await api('PUT', '/api/area/epc-key', { key: KEY });
    expect(saved.body).toMatchObject({ configured: true, source: 'settings' });
    epcAnswer = () => Response.json({ data: [] });
    expect((await api('POST', '/api/area/epc-key/check')).status).toBe(200);
    expect(asked.at(-1)).toBe(`Bearer ${KEY}`);
    const kept = JSON.stringify((await db.query('SELECT * FROM app_secrets')).rows) + JSON.stringify((await db.query('SELECT * FROM audit_log')).rows);
    expect(kept).not.toContain(KEY);
    expect((await api('GET', '/api/area/epc-key')).raw + saved.raw).not.toContain(KEY);
  });
  it('can only be changed by the owner, signed in', async () => {
    expect((await api('PUT', '/api/area/epc-key', { key: 'x' }, 'automation-secret')).status).toBe(403);
    await api('POST', '/api/users', { email: 'member@example.com', name: 'Sample Member', password: 'sample-password-2', role: 'member', access: [] });
    const member = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'member@example.com', password: 'sample-password-2' } })).json().token;
    expect(member).toBeTruthy();
    for (const [method, url] of [['GET', '/api/area/epc-key'], ['PUT', '/api/area/epc-key'], ['POST', '/api/area/epc-key/check'], ['GET', '/api/area/rent-analysis?postcode=AA1%201AA&beds=2'], ['GET', '/api/research/runs/x/log']])
      expect((await api(method, url, method === 'GET' ? undefined : { key: 'x' }, member)).status, url).toBe(403);
  });
  it('goes back to the server’s key when removed', async () => {
    expect((await api('PUT', '/api/area/epc-key', { key: '' })).body.source).toBe('server');
  });
});

describe('contact field history (F-461)', () => {
  it('lists what a field used to say and puts an old value back', async () => {
    const { id } = (await api('POST', '/api/contacts', { name: 'Sample Agent', kind: 'agent', phone: '07700 900001' })).body;
    await api('PATCH', `/api/contacts/${id}`, { phone: '07700 900002' });
    await api('PATCH', `/api/contacts/${id}`, { notes: 'Nothing to do with the phone' });
    await api('PATCH', `/api/contacts/${id}`, { phone: null });
    const url = `/api/contacts/${id}/field-history`;
    const list = (await api('GET', `${url}?field=phone`)).body;
    const digits = (v) => (v || '').replace(/\D/g, '').slice(-4);
    expect(list.map((h) => digits(h.values.phone))).toEqual(['', '0002', '0001']);
    expect(list.map((h) => h.current)).toEqual([true, false, false]);
    expect(list[1].at).toBeTruthy();
    const back = await api('POST', `${url}/restore`, { field: 'phone', entry: list[2].id });
    expect(back.status).toBe(200);
    expect(digits((await api('GET', `/api/contacts/${id}`)).body.phone)).toBe('0001');
    expect((await api('GET', `${url}?field=phone`)).body).toHaveLength(4); // restoring is a change of its own
    expect((await api('GET', `${url}?field=deleted_at`)).status).toBe(400);
    expect((await api('POST', `${url}/restore`, { field: 'phone', entry: 'nope' })).status).toBe(404);
  });
});

describe('rent estimate (F-469)', () => {
  it('uses homes with the same bedrooms nearby, and says when there are too few', async () => {
    const add = (n, beds, sector, rent, key = null) => db.query(
      'INSERT INTO rent_comparables (id, listing_key, address, postcode, sector, beds, property_type, rent_monthly) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [`rc${n}`, key, `${n} Sample Street`, `${sector}AA`, sector, beds, 'terraced', rent]);
    await add(1, 2, 'AA1 1', 700); await add(2, 2, 'AA1 1', 750); await add(3, 3, 'AA1 1', 2000);
    await add(4, 2, 'AA1 1', 5000, 'ons-voa:sample');
    const get = async () => (await api('GET', '/api/area/rent-analysis?postcode=AA1%201AA&beds=2&type=terraced')).body;
    expect(await get()).toMatchObject({ basis: null, middle: null, found: 2 });
    await add(5, 2, 'AA1 1', 800);
    expect(await get()).toMatchObject({ basis: { area: 'AA1 1', sameType: true }, count: 3, middle: 750, low: 700, high: 800 });
    expect((await api('GET', '/api/area/rent-analysis?postcode=AA1%201AA')).status).toBe(400);
  });
});

describe('decisions from a run (F-463)', () => {
  it('names the run and the record it is for', async () => {
    const contact = (await api('POST', '/api/contacts', { name: 'Sample Tenant', kind: 'other' })).body;
    await db.query("INSERT INTO recipes (id, name, slug, steps) VALUES ('rec1', 'Sample recipe', 'sample-recipe', '[]')");
    await db.query("INSERT INTO recipe_runs (id, recipe_id, recipe_version, status, record_type, record_id) VALUES ('run1', 'rec1', 1, 'waiting', 'contact', $1)", [contact.id]);
    await db.query("INSERT INTO approvals (id, kind, title, record_type, record_id, payload, status) VALUES ('ap1', 'other', 'Sample decision', 'recipe_run', 'run1', '{}', 'pending')");
    const found = (await api('GET', '/api/approvals?status=pending')).body;
    const row = (found.items || found).find((a) => a.id === 'ap1');
    expect(row.run).toMatchObject({ id: 'run1', name: 'Sample recipe', record: { type: 'contact', label: 'Sample Tenant', href: `#/contact/${contact.id}` } });
    expect((await api('GET', '/api/runs/run1')).body.attached.label).toBe('Sample Tenant');
  });
});

describe('search run log (F-458)', () => {
  it('keeps each step of a failed run, without the key', async () => {
    const search = (await api('POST', '/api/research/searches', { config: { name: 'Sample search', postcode: 'AA1 1AA', websites: ['homes.test'], agent: 'env::scout',
      intervalMinutes: 60, resultsPerSite: 5, rules: { distance: { max: 2 } } } })).body;
    const { id } = (await api('POST', `/api/research/searches/${search.id}/run`, {})).body;
    let run;
    await expect.poll(async () => { run = (await api('GET', `/api/research/runs/${id}/log`)).body; return run.status; }, { timeout: 6000 }).toBe('failed');
    expect(run).toMatchObject({ search: 'Sample search', detailed: true, setup: { model: 'scout', gateway: 'https://hermes.test/v1' } });
    const call = run.log.find((l) => l.text.includes('/chat/completions'));
    expect(call).toMatchObject({ level: 'warning', site: 'https://homes.test/' });
    expect(call.text).toContain('HTTP 500');
    expect(call.more[0]).toContain('Upstream said no');
    expect(run.log.some((l) => l.level === 'error' && l.more?.length)).toBe(true);
    expect(JSON.stringify(run)).not.toContain('hermes-secret-1');
    // The page that refreshes every few seconds doesn't carry it.
    const listed = (await api('GET', '/api/research')).body.jobs[0].runs[0];
    expect(listed.report.log).toBeUndefined();
    expect(listed.report.sites[0].error).toBeTruthy();
    await db.query("UPDATE deal_search_runs SET report = $2 WHERE id = $1", [id, JSON.stringify({ error: 'Old failure' })]);
    expect((await api('GET', `/api/research/runs/${id}/log`)).body).toMatchObject({ detailed: false, log: [], report: { error: 'Old failure' } });
    expect((await api('GET', '/api/research/runs/none/log')).status).toBe(404);
  });
  it('counts repeated questions on one line and leaves the answer readable', async () => {
    const log = runLogger();
    const ask = log.watch(async () => Response.json({ status: 'running' }));
    for (let i = 0; i < 5; i++) expect(await (await ask('https://hermes.test/v1/runs/abc')).json()).toEqual({ status: 'running' });
    expect(log.saved().log).toHaveLength(1);
    expect(log.saved().log[0]).toMatchObject({ times: 5 });
    const broken = log.watch(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }); });
    await expect(broken('https://hermes.test/v1/runs')).rejects.toThrow('fetch failed');
    expect(log.saved().log.at(-1).more.join('\n')).toContain('ECONNREFUSED');
  });
});
