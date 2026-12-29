import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { buildMcpGateway } from '../src/mcp/gateway.js';
import { TYPES } from '../src/mcp/data.js';
import { AREAS } from '../src/mcp/keys.js';
import { clean } from '../src/mcp/activity.js';
import { createRecipe, startRun } from '../src/domain/recipes/engine.js';
import { writeRecipeAudit } from '../src/domain/recipes/safety.js';

const AUTOMATION = 'automation-token-for-tests';
const PASSWORD = 'long-enough-password';
let db, app, gateway, url, owner, mine, theirs, here, there;
const call = async (method, path, payload, as = owner) => {
  const r = await app.inject({ method, url: path, payload, headers: { authorization: `Bearer ${as}` } });
  return { status: r.statusCode, body: r.json() };
};
const post = async (path, body) => { const r = await call('POST', path, body); expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); return r.body; };
const newKey = (more = {}) => post('/api/mcp/keys', { name: 'Test agent', areas: AREAS.map((a) => a.id), entity_ids: [mine.id], days: 30, password: PASSWORD, ...more });
const raw = (headers = {}, body = { jsonrpc: '2.0', id: 1, method: 'tools/list' }, path = '/mcp', method = 'POST') =>
  gateway.inject({ method, url: path, headers: { accept: 'application/json, text/event-stream', ...headers }, ...(method === 'POST' ? { payload: body } : {}) });
const auth = (k) => ({ authorization: `Bearer ${k.key ?? k}` });
/** A real client over real HTTP. */
async function agent(key) {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: auth(key) } }));
  return {
    tools: async () => (await client.listTools()).tools.map((t) => t.name),
    use: async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); const t = r.content[0].text; return r.isError ? { error: t } : JSON.parse(t); },
    close: () => client.close(),
  };
}

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(join(tmpdir(), 'nectar-mcp-')), apiToken: AUTOMATION, agent: { env: {}, notify: null } });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Sample Owner', password: PASSWORD }, AUTOMATION)).body.token;
  mine = await post('/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company', notes: 'SECRET-NOTE' });
  theirs = await post('/api/entities', { name: 'Private Holding Ltd', kind: 'ltd_company' });
  here = await post('/api/properties', { name: '12 Sample Street', entity_id: mine.id, purchase_price: 100000 });
  there = await post('/api/properties', { name: '99 Hidden Road', entity_id: theirs.id });
  for (const p of [here, there]) {
    await post('/api/tenancies', { property_id: p.id, tenants: ['Tina Tenant'], rent: 700, deposit_ref: 'SECRET-REF', notes: 'Keysafe 1234' });
    await post('/api/ledger', { entity_id: p.entity_id, property_id: p.id, date: '2026-06-01', amount: p === here ? 700 : 9999, category: 'Rent', capital_or_revenue: 'revenue', description: 'From T Tenant' });
    const project = await post('/api/projects', { entity_id: p.entity_id, property_id: p.id, name: `Works at ${p.name}` });
    await post('/api/tasks', { project_id: project.id, name: `Task at ${p.name}` });
  }
  await post('/api/insurance', { entity_id: mine.id, property_id: here.id, insurer: 'Sample Insurer', policy_number: 'SECRET-POLICY' });
  await post('/api/contacts', { name: 'Sam Sample', phone: '07700 900123' });
  gateway = buildMcpGateway({ db, logs: app.logs, publicUrl: 'https://mcp.example.org/mcp' });
  await gateway.listen({ host: '127.0.0.1', port: 0 });
  url = `http://127.0.0.1:${gateway.server.address().port}/mcp`;
});
afterAll(async () => { await gateway?.close(); await app?.close(); });
beforeEach(() => call('PUT', '/api/mcp', { enabled: true }));

describe('who gets in', () => {
  it('is off until an owner switches it on, and switching off works at once', async () => {
    const fresh = await connectMemory();
    await migrate(fresh);
    expect((await fresh.query('SELECT enabled FROM mcp_gateway')).rows).toEqual([{ enabled: false }]);
    const k = await newKey();
    expect((await raw(auth(k))).statusCode).toBe(200);
    await call('PUT', '/api/mcp', { enabled: false });
    expect((await raw(auth(k))).statusCode).toBe(401);
  });

  it('refuses sign-ins, the automation token, made-up, revoked and expired keys', async () => {
    for (const t of [owner, AUTOMATION, `nmcp_${'a'.repeat(43)}`, 'x']) expect((await raw(auth(t))).statusCode).toBe(401);
    expect((await raw()).statusCode).toBe(401);
    const k = await newKey();
    await call('DELETE', `/api/mcp/keys/${k.id}`);
    expect((await raw(auth(k))).statusCode).toBe(401);
    const old = await newKey();
    await db.query("UPDATE mcp_keys SET expires_at = now() - interval '1 second' WHERE id = $1", [old.id]);
    expect((await raw(auth(old))).statusCode).toBe(401);
  });

  it('stops when the owner who made the key loses access', async () => {
    const k = await newKey();
    await db.query('UPDATE users SET disabled = true');
    expect((await raw(auth(k))).statusCode).toBe(401);
    await db.query('UPDATE users SET disabled = false');
  });

  it('serves nothing but POST /mcp, and not from web pages or another address', async () => {
    const k = await newKey();
    for (const p of ['/', '/api/health', '/api/properties', '/api/auth/login', '/mcp/x', '/mcp/../api/users', '/webhooks/calls/vapi']) {
      const r = await raw(auth(k), {}, p);
      expect([p, r.statusCode, r.body]).toEqual([p, 404, '']);
    }
    expect((await raw(auth(k), null, '/mcp', 'GET')).statusCode).toBe(405);
    expect((await raw({ ...auth(k), origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await raw({ ...auth(k), host: 'evil.example' })).statusCode).toBe(403);
    expect((await raw({ ...auth(k), host: 'mcp.example.org' })).statusCode).toBe(200);
    expect((await raw(auth(k), [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }])).statusCode).toBe(400);
    expect((await raw(auth(k), { x: 'y'.repeat(70000) })).statusCode).toBe(413);
  });

  it("a key opens nothing in the app itself", async () => {
    const k = await newKey();
    for (const p of ['/api/properties', '/api/mcp', '/api/users']) expect((await call('GET', p, undefined, k.key)).status).toBe(401);
  });

  it('limits how fast one key can ask, without affecting others', async () => {
    const small = buildMcpGateway({ db, perMinute: 2 });
    const [a, b] = [await newKey(), await newKey()];
    const go = (k) => small.inject({ method: 'POST', url: '/mcp', headers: { accept: 'application/json, text/event-stream', ...auth(k) }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }).then((r) => r.statusCode);
    expect([await go(a), await go(a), await go(a), await go(b)]).toEqual([200, 200, 429, 200]);
    await small.close();
  });
});

describe('making keys', () => {
  it('needs a signed-in owner and their password', async () => {
    const body = { name: 'X', areas: ['portfolio'], entity_ids: [mine.id], days: 30, password: PASSWORD };
    for (const [m, p, b] of [['GET', '/api/mcp'], ['PUT', '/api/mcp', { enabled: true }], ['POST', '/api/mcp/keys', body], ['DELETE', '/api/mcp/keys/x']]) expect((await call(m, p, b, AUTOMATION)).status, p).toBe(403);
    await post('/api/users', { email: 'm@example.test', name: 'M', password: PASSWORD, role: 'member', access: [{ entity_id: mine.id, level: 'write' }] });
    const member = (await call('POST', '/api/auth/login', { email: 'm@example.test', password: PASSWORD })).body.token;
    expect((await call('POST', '/api/mcp/keys', body, member)).status).toBe(403);
    expect((await call('POST', '/api/mcp/keys', { ...body, password: 'wrong' })).status).toBe(403);
    for (const bad of [{ areas: [] }, { areas: ['everything'] }, { entity_ids: [] }, { entity_ids: ['nope'] }, { days: 0 }, { days: 9999 }, { name: '' }]) expect((await call('POST', '/api/mcp/keys', { ...body, ...bad })).status, JSON.stringify(bad)).toBe(400);
  });

  it('shows the key once and keeps only its hash', async () => {
    const k = await newKey();
    const listed = JSON.stringify((await call('GET', '/api/mcp')).body);
    const stored = JSON.stringify([(await db.query('SELECT * FROM mcp_keys')).rows, (await db.query('SELECT * FROM audit_log')).rows]);
    for (const s of [listed, stored]) expect(s).not.toContain(k.key);
    expect(listed).not.toContain('key_hash');
  });
});

describe('what an agent can read', () => {
  it('sees only the owners it was given, whichever way it asks', async () => {
    const a = await agent(await newKey());
    expect((await a.use('about')).owners.map((o) => o.name)).toEqual(['Sample Lettings Ltd']);
    const seen = [];
    for (const type of Object.keys(TYPES)) seen.push(await a.use('list_records', { type }));
    seen.push(await a.use('profit_and_loss', { tax_year: 2026 }), await a.use('list_records', { type: 'properties', entity_id: theirs.id }), await a.use('list_records', { type: 'properties', query: 'Hidden' }));
    const all = JSON.stringify(seen);
    expect(all).toContain('12 Sample Street');
    for (const hidden of ['Hidden Road', 'Private Holding', there.id, theirs.id, '9999']) expect(all).not.toContain(hidden);
    expect(await a.use('get_record', { type: 'properties', id: there.id })).toEqual(await a.use('get_record', { type: 'properties', id: 'made-up' }));
    expect((await a.use('get_record', { type: 'properties', id: here.id })).record.name).toBe('12 Sample Street');
    expect((await a.use('profit_and_loss', { tax_year: 2026 })).total.income).toBe(700);
    await a.close();
  });

  it('never shares references, even with every area, and keeps the rest behind its area', async () => {
    const all = await agent(await newKey());
    const everything = JSON.stringify(await Promise.all(Object.keys(TYPES).map((type) => all.use('list_records', { type }))));
    expect(everything).not.toMatch(/SECRET/);
    expect(everything).toMatch(/Tina Tenant.*Keysafe 1234|Keysafe 1234/);
    await all.close();
    const little = await agent(await newKey({ areas: ['portfolio'] }));
    expect(await little.tools()).toEqual(['about', 'list_records', 'get_record']);
    const some = JSON.stringify(await Promise.all(['entities', 'properties', 'tenancies', 'insurance'].map((type) => little.use('list_records', { type }))));
    expect(some).toContain('12 Sample Street');
    expect(some).not.toMatch(/Tina|Keysafe|\b700\b|\b100000\b/); // whole numbers: a random id can hold "700"
    // Searching can't be used to test for something the key can't see.
    expect((await little.use('list_records', { type: 'tenancies', query: 'Tina' })).records).toEqual([]);
    for (const type of ['contacts', 'loans', 'users', 'mcp_keys', '__proto__']) expect((await little.use('list_records', { type })).error, type).toBeTruthy();
    await little.close();
  });

  it('filters, pages and explains mistakes', async () => {
    const a = await agent(await newKey());
    await post('/api/contacts', { name: 'Pat Example' });
    const first = await a.use('list_records', { type: 'contacts', limit: 1 });
    const second = await a.use('list_records', { type: 'contacts', limit: 1, offset: first.next_offset });
    expect(first.records[0].id).not.toBe(second.records[0].id);
    expect(second.next_offset).toBeUndefined();
    expect((await a.use('list_records', { type: 'transactions', from: '2026-07-01' })).records).toEqual([]);
    expect((await a.use('list_records', { type: 'transactions', from: '2026-05-01', to: '2026-06-30' })).records).toHaveLength(1);
    expect((await a.use('list_records', { type: 'transactions', from: "2026-01-01' OR 1=1" })).error).toBeTruthy();
    expect((await a.use('list_records', { type: 'contacts', property_id: here.id })).error).toContain("can't be filtered");
    expect((await a.use('list_records', { type: 'properties', query: "'; DROP TABLE properties; --" })).records).toEqual([]);
    await a.close();
  });

  it('runs in a transaction that cannot write', async () => {
    await expect(db.transaction(async (tx) => { await tx.query('SET TRANSACTION READ ONLY'); await tx.query("UPDATE properties SET name = 'x'"); })).rejects.toThrow(/read-only/);
    expect(await (async () => { const a = await agent(await newKey()); const t = await a.tools(); await a.close(); return t; })()).toEqual(['about', 'list_records', 'get_record', 'needs_attention', 'list_recipe_runs', 'get_recipe_run', 'profit_and_loss']);
  });

  it('changes what a key can read without replacing it, with the password', async () => {
    const k = await newKey({ areas: ['portfolio'] });
    const change = (body, as) => call('PUT', `/api/mcp/keys/${k.id}`, { areas: ['recipes'], entity_ids: [theirs.id], password: PASSWORD, ...body }, as);
    expect((await change({ password: 'wrong' })).status).toBe(403);
    expect((await change({}, AUTOMATION)).status).toBe(403);
    expect((await change({ areas: ['everything'] })).status).toBe(400);
    expect((await change({ entity_ids: [] })).status).toBe(400);
    const done = await change({});
    expect(done.body).toMatchObject({ id: k.id, areas: ['recipes'], entity_ids: [theirs.id], expires_at: k.expires_at });
    const a = await agent(k);
    expect(await a.tools()).toEqual(['about', 'list_recipe_runs', 'get_recipe_run']);
    expect((await a.use('about')).owners.map((o) => o.name)).toEqual(['Private Holding Ltd']);
    await a.close();
    await call('DELETE', `/api/mcp/keys/${k.id}`);
    expect((await change({})).status).toBe(404);
  });

  it('is logged by key name', async () => {
    const k = await newKey({ name: 'Logged agent' });
    const a = await agent(k);
    await a.use('list_records', { type: 'properties' });
    await a.close();
    const { items } = (await call('GET', '/api/logs?source=mcp&q=Logged')).body;
    expect(items[0]).toMatchObject({ actor: 'agent: Logged agent', details: { asked: { type: 'properties' }, records: 1 } });
    expect(JSON.stringify(items)).not.toContain(k.key);
    expect((await call('GET', '/api/mcp')).body.keys.find((x) => x.id === k.id)).toMatchObject({ uses: 1, last_used_at: expect.any(String) });
  });
});

describe('recipe logs and what needs attention', () => {
  const runs = {};
  const EVERYTHING = AREAS.map((a) => a.id);
  const read = async (tool, args, more = {}) => { const a = await agent(await newKey(more)); const out = await a.use(tool, args); await a.close(); return out; };
  const both = () => [mine.id, theirs.id];

  beforeAll(async () => {
    const recipe = await createRecipe(db, { name: 'Rent chaser', enabled: true, steps: [{ id: 'mail', name: 'Email the tenant', type: 'email.send', config: { to: 'tenant@example.test', subject: 'SECRET-SUBJECT', body: 'SECRET-BODY' } }] });
    const contact = (await db.query("SELECT id FROM contacts WHERE name = 'Sam Sample'")).rows[0];
    for (const [name, opts] of Object.entries({ here: { propertyId: here.id }, there: { propertyId: there.id }, loose: { record_type: 'contact', record_id: contact.id, inputs: { word: 'SECRET-INPUT' } } })) {
      runs[name] = (await startRun(db, recipe.id, opts)).id;
      await db.query(`UPDATE recipe_step_runs SET status = 'failed', finished_at = now(), error = $2, resolved_config = '{"body":"SECRET-CONFIG"}', output = $3 WHERE run_id = $1`,
        [runs[name], `Mail server refused tenant@example.test (07700 900456), token=SECRET-TOKEN at https://mail.example.test/send?key=SECRET-KEY for ${name}`, JSON.stringify({ approved: true, summary: `Result for ${name}`, body: 'SECRET-OUTPUT', transcript: 'SECRET-TRANSCRIPT' })]);
      await db.query("UPDATE recipe_runs SET status = 'failed', finished_at = now(), ai_review = $2 WHERE id = $1", [runs[name], JSON.stringify({ important: true, summary: `Review of ${name}` })]);
      await writeRecipeAudit(db, { runId: runs[name], actor: 'owner@example.test', type: 'step.failed', detail: { stepId: 'mail', error: 'Refused', to: 'SECRET-TO' } });
    }
    const ask = (id, title, more) => db.query('INSERT INTO approvals (id, title, summary, payload, entity_id, record_type, record_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [id, title, 'Because of the leak', '{"body":"SECRET-DRAFT"}', more.entity ?? null, more.type ?? null, more.id ?? null, more.expires ?? null]);
    await ask('d-here', 'Decide for here', { type: 'property', id: here.id });
    await ask('d-there', 'Decide for there', { type: 'property', id: there.id });
    await ask('d-run-there', 'Run decision there', { type: 'recipe_run', id: runs.there });
    await ask('d-mixed', 'Mixed owners', { entity: mine.id, type: 'property', id: there.id });
    await ask('d-loose', 'Loose decision', {});
    await ask('d-old', 'Out of date', { type: 'property', id: here.id, expires: '2020-01-01' });
    for (const p of [here, there]) {
      await post('/api/loans', { entity_id: p.entity_id, property_id: p.id, lender: `Lender for ${p.name}`, balance: 1, fixed_until: '2020-01-01' });
      await db.query("INSERT INTO call_records (id, direction, provider, provider_call_id, from_number, property_id, status, summary, transcript) VALUES ($1, 'inbound', 'mock', $1, '07700 900789', $2, 'voicemail', 'Boiler is broken', '[\"SECRET-TRANSCRIPT\"]')", [`call-${p.id}`, p.id]);
      await db.query("INSERT INTO emails (id, message_id, direction, from_address, from_name, subject, body_text, received_at, needs_attention, property_id) VALUES ($1, $1, 'in', 'agent@example.test', 'Ada Agent', $2, 'SECRET-EMAIL', now(), true, $3)", [`mail-${p.id}`, `Leak at ${p.name}`, p.id]);
    }
  });

  it('shows only what belongs to the owners on the key', async () => {
    const need = await read('needs_attention', { limit: 50 });
    expect(need.decisions.items.map((d) => d.id)).toEqual(['d-here']);
    expect(need.due.items.some((d) => d.title.includes('Lender for 12 Sample Street'))).toBe(true);
    expect(need.emails.items).toEqual([expect.objectContaining({ subject: 'Leak at 12 Sample Street', from: 'Ada Agent' })]);
    expect(need.calls.items).toEqual([expect.objectContaining({ status: 'voicemail', property_id: here.id })]);
    expect(need.recipe_runs.items.map((r) => r.id)).toEqual([runs.here]);
    expect(need.note).toContain('left out');
    const listed = await read('list_recipe_runs', {});
    expect(listed.records.map((r) => r.id)).toEqual([runs.here]);
    for (const bit of ['Hidden Road', there.id, theirs.id, 'loose', 'there']) expect(JSON.stringify([need, listed])).not.toContain(bit === 'there' ? 'for there' : bit);
    for (const id of [runs.there, runs.loose, 'made-up']) expect(await read('get_recipe_run', { id })).toEqual({ error: 'No recipe run with that ID.' });
    expect((await read('needs_attention', { entity_id: theirs.id })).error).toBe('Not available.');
    expect((await read('list_recipe_runs', { property_id: there.id })).records).toEqual([]);
  });

  it('shows items with no owner to a key that covers every owner', async () => {
    const need = await read('needs_attention', { limit: 50 }, { entity_ids: both() });
    expect(need.decisions.items.map((d) => d.id).sort()).toEqual(['d-here', 'd-loose', 'd-mixed', 'd-run-there', 'd-there']);
    expect(need.note).toBeUndefined();
    expect(need.total).toBe(['decisions', 'due', 'emails', 'calls', 'recipe_runs'].reduce((n, k) => n + need[k].total, 0));
    expect((await read('list_recipe_runs', {}, { entity_ids: both() })).records).toHaveLength(3);
    const one = await read('needs_attention', { entity_id: mine.id, limit: 50 }, { entity_ids: both() });
    expect(one.recipe_runs.items.map((r) => r.id)).toEqual([runs.here]);
    expect(JSON.stringify(one)).not.toContain('Hidden Road');
  });

  it('gives the steps, error and log of a run, never what it was set to send', async () => {
    const full = await read('get_recipe_run', { id: runs.here });
    expect(full.run).toMatchObject({ recipe: 'Rent chaser', status: 'failed', property_id: here.id, review: 'Review of here' });
    expect(full.steps).toEqual([expect.objectContaining({ step: 'mail', name: 'Email the tenant', type: 'email.send', status: 'failed', result: { approved: true, summary: 'Result for here' } })]);
    expect(full.steps[0].error).toContain('tenant@example.test');
    expect(full.log.at(-1)).toMatchObject({ by: 'person', event: 'step.failed', step: 'mail', error: 'Refused' });
    expect(full.log[0].event).toBe('run.started');
    const all = JSON.stringify([full, await read('list_recipe_runs', {}, { entity_ids: both() }), await read('needs_attention', { limit: 50 }, { entity_ids: both() })]);
    expect(all).not.toMatch(/SECRET/);
    expect(all).not.toContain('owner@example.test');
  });

  it('keeps wording, people and money behind their own areas', async () => {
    const only = (areas) => ({ entity_ids: both(), areas });
    const full = JSON.stringify(await read('get_recipe_run', { id: runs.here }, only(['recipes'])));
    expect(full).toContain('[email]');
    expect(full).not.toMatch(/tenant@|07700|Result for|Review of/);
    const need = await read('needs_attention', { limit: 50 }, only(['attention']));
    expect(JSON.stringify(need)).not.toMatch(/Lender|Ada|Because of|Boiler|Refused|Mail server|07700/);
    expect(need.needs_more_access).toMatch(/Money/);
    expect(need.needs_more_access).toMatch(/People/);
    // A key made before these areas existed gets neither.
    const old = await agent(await newKey({ areas: EVERYTHING.filter((a) => !['attention', 'recipes'].includes(a)) }));
    expect(await old.tools()).toEqual(['about', 'list_records', 'get_record', 'profit_and_loss']);
    expect((await old.use('list_recipe_runs')).error).toBeTruthy();
    await old.close();
  });

  it('filters and pages runs', async () => {
    const more = { entity_ids: both() };
    const first = await read('list_recipe_runs', { limit: 2 }, more);
    const rest = await read('list_recipe_runs', { limit: 2, offset: first.next_offset }, more);
    expect(new Set([...first.records, ...rest.records].map((r) => r.id)).size).toBe(3);
    expect(rest.next_offset).toBeUndefined();
    const count = async (args) => (await read('list_recipe_runs', args, more)).records?.length;
    expect([await count({ status: 'failed' }), await count({ status: 'completed' }), await count({ recipe: 'rent' }), await count({ recipe: 'boiler' }), await count({ to: '2020-01-01' }), await count({ from: '2020-01-01' })]).toEqual([3, 0, 3, 0, 0, 3]);
    expect((await read('list_recipe_runs', { from: 'yesterday' }, more)).error).toBeTruthy();
  });

  it('cleans free text but leaves ordinary words, dates and IDs alone', () => {
    const none = { areas: [] };
    for (const same of ['Due 2026-12-23 10:05, fix-the-boiler-at-12-sample-street-by-friday', here.id, 'Rent of £1,250.00 is 14 days late']) expect(clean(none, same)).toBe(same);
    expect(clean({ areas: ['contacts'] }, 'Authorization: Bearer abcdefgh12345678 sk-abc123def456ghi')).not.toMatch(/abcdefgh|abc123/);
    expect(clean(none, 'Ring +44 7700 900123')).toBe('Ring [phone]');
  });
});

describe('changing records', () => {
  const EDITS = ['properties', 'compliance', 'tenancies', 'loans', 'insurance', 'valuations', 'projects', 'tasks', 'deals', 'contacts', 'companies'];
  const rowOf = async (table, id) => (await db.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0];

  it('is off for every key until chosen, and only for records the key can read', async () => {
    const k = await newKey();
    expect(k.edits).toEqual([]);
    const a = await agent(k);
    expect(await a.tools()).not.toContain('change_record');
    await a.close();
    // Asking for the tool by name gets nowhere either.
    const r = await raw(auth(k), { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'change_record', arguments: { type: 'properties', id: here.id, fields: { name: 'X' } } } });
    expect(r.body).toMatch(/not found|isError":true/i);
    expect((await rowOf('properties', here.id)).name).toBe('12 Sample Street');
    const body = { name: 'X', areas: ['portfolio'], entity_ids: [mine.id], days: 30, password: PASSWORD };
    for (const edits of [['tasks'], ['entities'], ['transactions'], ['users'], ['constructor']]) expect((await call('POST', '/api/mcp/keys', { ...body, edits })).status, edits[0]).toBe(400);
    expect((await call('GET', '/api/mcp')).body.edits.map((e) => e.id).sort()).toEqual([...EDITS, 'build_messages', 'build_recipes', 'skip_steps'].sort());
  });

  it('is chosen one kind of record at a time, and can be taken away', async () => {
    const k = await newKey({ edits: ['tasks'] });
    const a = await agent(k);
    expect(await a.tools()).toEqual(expect.arrayContaining(['add_record', 'change_record']));
    expect(Object.keys((await a.use('about')).can_change)).toEqual(['tasks']);
    const task = (await a.use('list_records', { type: 'tasks' })).records[0];
    const done = await a.use('change_record', { type: 'tasks', id: task.id, fields: { priority: 'high', due_on: '2027-01-05' } });
    expect(done).toMatchObject({ record: { priority: 'high', due_on: '2027-01-05' }, was: { priority: 'normal', due_on: null } });
    expect((await db.query("SELECT actor, action FROM audit_log WHERE record_id = $1 ORDER BY id DESC LIMIT 1", [task.id])).rows[0]).toEqual({ actor: 'agent: Test agent', action: 'update' });
    expect((await a.use('change_record', { type: 'properties', id: here.id, fields: { name: 'X' } })).error).toBeTruthy();
    const read = { areas: k.areas, entity_ids: k.entity_ids, password: PASSWORD };
    expect((await call('PUT', `/api/mcp/keys/${k.id}`, read)).body.edits).toEqual([]);
    expect((await a.use('change_record', { type: 'tasks', id: task.id, fields: { priority: 'low' } })).error).toBeTruthy();
    expect((await rowOf('tasks', task.id)).priority).toBe('high');
    await a.close();
  });

  it('keeps to the key’s owners, whatever it names', async () => {
    const a = await agent(await newKey({ edits: EDITS }));
    const theirTask = (await db.query('SELECT t.id, t.project_id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.entity_id = $1', [theirs.id])).rows[0];
    for (const [tool, args] of [
      ['change_record', { type: 'properties', id: there.id, fields: { name: 'X' } }],
      ['change_record', { type: 'tasks', id: theirTask.id, fields: { name: 'X' } }],
      ['add_record', { type: 'tasks', fields: { project_id: theirTask.project_id, name: 'X' } }],
      ['add_record', { type: 'properties', fields: { entity_id: theirs.id, name: 'X' } }],
      ['add_record', { type: 'projects', fields: { entity_id: mine.id, property_id: there.id, name: 'X' } }],
      ['add_record', { type: 'loans', fields: { entity_id: mine.id, property_id: there.id, lender: 'X' } }],
      ['add_record', { type: 'tenancies', fields: { property_id: there.id } }],
      ['change_record', { type: 'properties', id: here.id, fields: { entity_id: theirs.id } }],
    ]) expect((await a.use(tool, args)).error, JSON.stringify(args)).toBeTruthy();
    expect((await rowOf('properties', there.id)).name).toBe('99 Hidden Road');
    const deal = await post('/api/deals', { entity_id: theirs.id, stage: 'Lead', data: { address: '99 Hidden Road' } });
    expect((await a.use('change_record', { type: 'deals', id: deal.id, fields: { askingPrice: 1 } })).error).toBeTruthy();
    await a.close();
  });

  it('takes only listed fields with sensible values', async () => {
    const a = await agent(await newKey({ edits: EDITS }));
    for (const fields of [{ custom: 'x' }, { letting_agent_id: 'x' }, { freeagent_ref: 'x' }, { id: 'x' }, { __proto__x: 'x' }, { constructor: 'x' }, { beds: 'three' }, { beds: 1.5 }, { purchase_price: -1 }, { acquired_on: '2026-02-30' }, { nation: 'france' }, { name: '' }, { name: null }, { name: 'a\u0000b' }, { name: 'x'.repeat(201) }, {}])
      expect((await a.use('change_record', { type: 'properties', id: here.id, fields })).error, JSON.stringify(fields)).toBeTruthy();
    expect((await a.use('add_record', { type: 'compliance', fields: { property_id: here.id, rule_key: 'made_up' } })).error).toMatch(/use one of/);
    expect((await a.use('add_record', { type: 'tasks', fields: { name: 'No project' } })).error).toMatch(/project_id/);
    // Without Money it can't see a price, so it can't set one.
    const b = await agent(await newKey({ areas: ['portfolio'], edits: ['properties'] }));
    expect((await b.use('change_record', { type: 'properties', id: here.id, fields: { purchase_price: 5 } })).error).toMatch(/can't be changed/);
    expect((await b.use('change_record', { type: 'properties', id: here.id, fields: { beds: 3 } })).record.beds).toBe(3);
    await a.close(); await b.close();
  });

  it('adds each kind of record it is allowed', async () => {
    const a = await agent(await newKey({ edits: EDITS }));
    const add = async (type, fields) => { const r = await a.use('add_record', { type, fields }); expect(r.error, `${type} ${r.error}`).toBeUndefined(); return r.record; };
    const link = { entity_id: mine.id, property_id: here.id };
    const project = await add('projects', { ...link, name: 'New bathroom' });
    const task = await add('tasks', { project_id: project.id, name: 'Get quotes', done_at: '2026-01-05' });
    await add('tasks', { project_id: project.id, parent_id: task.id, name: 'Ring round' });
    await add('properties', { entity_id: mine.id, name: '14 Sample Street' });
    await add('compliance', { property_id: here.id, rule_key: 'epc', last_done: '2026-01-01' });
    await add('tenancies', { property_id: here.id, tenants: ['Sam Sample'], rent: 700, start_on: '2026-01-01' });
    await add('loans', { ...link, lender: 'Sample Bank', balance: 50000, rate: 4.5 });
    await add('insurance', { ...link, insurer: 'Sample Insurer' });
    await add('valuations', { property_id: here.id, valued_on: '2026-01-01', amount: 150000 });
    const company = await add('companies', { name: 'Sample Agents' });
    await add('contacts', { name: 'Pat Sample', company_id: company.id, email: 'pat@example.test' });
    const deal = await add('deals', { address: '20 Sample Street', askingPrice: 90000 });
    expect((await rowOf('deals', deal.id)).data).toMatchObject({ id: deal.id, stage: 'Lead', address: '20 Sample Street' });
    const moved = await a.use('change_record', { type: 'deals', id: deal.id, fields: { stage: 'Viewed' } });
    expect(moved.record.stage).toBe('Viewed');
    expect((await rowOf('deals', deal.id)).data).toMatchObject({ stage: 'Viewed', decisions: [{ from: 'Lead', to: 'Viewed' }] });
    // Dropping one would delete its files two weeks later.
    expect((await a.use('change_record', { type: 'deals', id: deal.id, fields: { stage: 'Dropped' } })).error).toMatch(/Only a person/);
    await a.close();
  });

  it('can’t redirect a message or set one going', async () => {
    const a = await agent(await newKey({ edits: EDITS }));
    const c = await post('/api/contacts', { name: 'Alex Sample', phone: '07700 900456' });
    expect((await a.use('change_record', { type: 'contacts', id: c.id, fields: { phone: '07700 900999' } })).error).toMatch(/Only a person/);
    expect((await a.use('change_record', { type: 'contacts', id: c.id, fields: { phone: null } })).error).toMatch(/Only a person/);
    expect((await a.use('change_record', { type: 'contacts', id: c.id, fields: { do_not_call: false } })).error).toBeTruthy();
    expect((await a.use('change_record', { type: 'contacts', id: c.id, fields: { email: 'alex@example.test' } })).record.email).toBe('alex@example.test');
    expect((await a.use('change_record', { type: 'contacts', id: c.id, fields: { email: 'other@example.test' } })).error).toMatch(/Only a person/);
    const r = await createRecipe(db, { name: 'Ring the plumber', enabled: true, trigger: { kind: 'manual' }, steps: [{ id: 'ring', type: 'call.place', name: 'Ring', config: { to: '07700900456', goal: 'Hello' }, next: null }] }, { actor: 'test' });
    expect((await a.use('change_record', { type: 'contacts', id: c.id, fields: { trades: ['plumber'] } })).error).toMatch(/Ring the plumber/);
    expect((await a.use('add_record', { type: 'contacts', fields: { name: 'X', phone: '07700 900999' } })).error).toMatch(/Ring the plumber/);
    await db.query('UPDATE recipes SET enabled = false WHERE id = $1', [r.id]);
    expect((await a.use('change_record', { type: 'contacts', id: c.id, fields: { trades: ['plumber'] } })).record.trades).toEqual(['plumber']);
    await a.close();
  });

  it('stops after a day’s worth of changes', async () => {
    const a = await agent(await newKey({ name: 'Busy agent', edits: ['properties'] }));
    await db.query("INSERT INTO audit_log (actor, action, record_type, record_id) SELECT 'agent: Busy agent', 'update', 'properties', 'x' FROM generate_series(1, 200)");
    expect((await a.use('change_record', { type: 'properties', id: here.id, fields: { beds: 2 } })).error).toMatch(/changes in a day/);
    await a.close();
  });
});
