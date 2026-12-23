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
    expect(some).not.toMatch(/Tina|Keysafe|700|100000/);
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
    expect(await (async () => { const a = await agent(await newKey()); const t = await a.tools(); await a.close(); return t; })()).toEqual(['about', 'list_records', 'get_record', 'profit_and_loss']);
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
