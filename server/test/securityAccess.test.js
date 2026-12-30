// A person given one owner's records, trying every route on another owner's. Plus the limits on guessing
// passwords, on the automation token, and on files made to tie up the server.
import { deflateRawSync } from 'node:zlib';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp, parseTrustProxy } from '../src/app.js';
import { openZip } from '../src/domain/officeText.js';

const PASSWORD = 'a-long-enough-password';
const ROBOT = 'test-automation-token';
const MARK = 'ZZMARK';
let db, app, dir, owner, member, mine, myPlace, theirs, place;
const ids = {};
const build = (d, more = {}) => buildApp({ db: d, attachmentsDir: path.join(dir, 'files'), agent: { notify: null, askAi: null, env: {} }, fetchImpl: async () => new Response('{}'), ...more });
const call = async (method, url, payload, token, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* not JSON */ }
  return { status: res.statusCode, body, raw: res.body };
};
const make = async (url, body) => { const r = await call('POST', url, body, owner); expect(r.status, `${url} ${r.raw}`).toBeLessThan(300); return r.body; };

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'access-'));
  app = await build(db, { apiToken: ROBOT });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD })).body.token;
  mine = await make('/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company' });
  myPlace = await make('/api/properties', { name: '12 Sample Street', entity_id: mine.id });
  theirs = ids.entity = await make('/api/entities', { name: `${MARK} Ltd`, kind: 'ltd_company', notes: MARK });
  place = ids.property = await make('/api/properties', { name: `${MARK} House`, entity_id: theirs.id, purchase_price: 100000, acquired_on: '2020-01-01' });
  const link = { entity_id: theirs.id, property_id: place.id };
  ids.project = await make('/api/projects', { ...link, name: `${MARK} project` });
  ids.task = await make('/api/tasks', { project_id: ids.project.id, name: `${MARK} task`, due_on: '2026-12-20' });
  ids.tenancy = await make('/api/tenancies', { property_id: place.id, tenants: [`${MARK} T`], rent: 700, start_on: '2025-01-01' });
  ids.loan = await make('/api/loans', { ...link, lender: `${MARK} Bank`, balance: 5, fixed_until: '2027-01-01' });
  ids.insurance = await make('/api/insurance', { ...link, insurer: `${MARK} Insurer`, renews_on: '2027-01-01' });
  ids.compliance = await make('/api/compliance', { property_id: place.id, rule_key: 'epc', next_due: '2027-01-01', notes: MARK });
  ids.ledger = await make('/api/ledger', { ...link, date: '2026-06-01', amount: 50, category: 'Rent', description: MARK });
  ids.valuation = await make('/api/valuations', { property_id: place.id, valued_on: '2026-01-01', amount: 1000, notes: MARK });
  ids.deal = await make('/api/deals', { stage: 'Lead', data: { id: 'd1', address: `${MARK} deal`, stage: 'Lead' } });
  ids.viewing = await make('/api/viewings', { title: `${MARK} viewing`, scheduled_for: '2026-12-30T10:00:00Z' });
  ids.person = await make('/api/people', { name: 'Sam Sample', other_income: 77777 });
  ids.contact = await make('/api/contacts', { name: 'Shared contact' });
  await make('/api/users', { email: 'member@example.test', name: 'Member', password: PASSWORD, role: 'member', access: [{ entity_id: mine.id, level: 'write' }] });
  member = (await call('POST', '/api/auth/login', { email: 'member@example.test', password: PASSWORD })).body.token;
}, 60000);
afterAll(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });

function routes() {
  const at = [];
  const out = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = line.match(/^([│ ]*)(?:├──|└──) (.*?)(?: \(([^)]*)\))?\s*$/);
    if (!m) continue;
    at.length = m[1].length / 4;
    at.push(m[2]);
    const url = at.join('');
    if (/^\/(api|webhooks|dev)\//.test(url)) for (const method of (m[3] || '').split(', ').filter((x) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(x))) out.push([method, url]);
  }
  return out;
}
const TYPES = ['people', 'entities', 'entity-shares', 'properties', 'property-ownership', 'deals', 'viewings', 'record-links', 'projects', 'tasks', 'loans', 'insurance', 'compliance', 'project-budget', 'valuations', 'tenancies', 'ledger', 'goals', 'automation-rules'];
const filled = (url) => [...new Set(Object.entries(ids).flatMap(([type, r]) => {
  const u = url.replace(':recordType', type).replace(/:(id|\w+Id)\b/g, r.id);
  return u.includes(':type') ? TYPES.map((t) => u.replace(':type', t)) : [u.replace(/:\w+/g, 'x').replace('*', '')];
}))];

describe('a person with one owner’s records', () => {
  it('restricts queue listing and cancellation to owners', async () => {
    const { scheduled } = await make('/api/email/schedule', {
      to: 'queue@example.test', subject: 'Queue access', sendAt: '2099-01-01T10:00:00Z',
    });
    const url = '/api/queue/email/' + scheduled.id;
    expect((await call('GET', '/api/queue', undefined, member)).status).toBe(403);
    expect((await call('DELETE', url, undefined, member)).status).toBe(403);
    const queue = await call('GET', '/api/queue', undefined, owner);
    expect(queue.body.items).toContainEqual(expect.objectContaining({ id: scheduled.id, kind: 'email' }));
    expect((await call('DELETE', url, undefined, owner)).status).toBe(200);
    expect((await call('GET', '/api/queue', undefined, owner)).body.items.map(item => item.id)).not.toContain(scheduled.id);
  });

  it('can’t read another owner’s through any route', async () => {
    const all = routes().filter(([m]) => m === 'GET');
    expect(all.length).toBeGreaterThan(130);
    const filters = `?entity_id=${theirs.id}&property_id=${place.id}&entityId=${theirs.id}&propertyId=${place.id}&from=2020-01-01&to=2027-12-31`;
    // The owner does find it on many of them, so finding nothing below means something.
    const seen = [];
    for (const [, u] of all) for (const url of filled(u)) if ((await call('GET', url, undefined, owner)).raw.includes(MARK)) seen.push(url);
    expect(seen.length).toBeGreaterThan(30);
    const wrong = [];
    for (const [, u] of all) for (const url of filled(u)) for (const q of ['', filters]) {
      const r = await call('GET', url + q, undefined, member);
      if (r.raw.includes(MARK) || r.raw.includes('77777') || r.status >= 500) wrong.push(`${r.status} ${url}${q && ' filtered'}`);
    }
    expect(wrong).toEqual([]);
  }, 120000);

  it('can’t change another owner’s through any route', async () => {
    const tables = ['entities', 'properties', 'property_ownership', 'projects', 'tasks', 'tenancies', 'loans', 'insurance_policies', 'compliance_items', 'ledger_lines', 'valuations', 'deals', 'viewings', 'people', 'users', 'settings', 'recipes', 'approvals', 'attachments', 'mcp_keys', 'record_links'];
    const snapshot = async () => { const out = {}; for (const t of tables) out[t] = (await db.query(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM ${t} t`)).rows[0].h; return out; };
    const before = await snapshot();
    const bodies = [{}, { entity_id: theirs.id }, { property_id: place.id }, { name: 'X', notes: 'X', status: 'ended', title: 'X', text: 'X', entity_id: theirs.id, property_id: place.id, project_id: ids.project.id, propertyId: place.id, entityId: theirs.id, projectId: ids.project.id }];
    const wrong = [];
    for (const [method, u] of routes()) {
      if (method === 'GET' || /^\/api\/auth\//.test(u)) continue;
      for (const url of filled(u)) for (const b of method === 'DELETE' ? [undefined] : bodies) {
        const r = await call(method, url, b, member);
        if (r.raw.includes(MARK) || r.status >= 500) wrong.push(`${r.status} ${method} ${url}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(await snapshot()).toEqual(before);
  }, 120000);

  it('can’t claim another owner’s property, or tie its own records to one', async () => {
    const own = (await db.query('SELECT id FROM property_ownership WHERE property_id = $1', [myPlace.id])).rows[0];
    const refused = [
      ['POST', '/api/property-ownership', { property_id: place.id, entity_id: mine.id, owned_from: '2026-01-01' }],
      ['PATCH', `/api/property-ownership/${own.id}`, { property_id: place.id }],
      ['DELETE', `/api/property-ownership/${own.id}`],
      ['POST', '/api/loans', { entity_id: mine.id, property_id: place.id, lender: 'X' }],
      ['POST', '/api/projects', { entity_id: mine.id, property_id: place.id, name: 'X' }],
      ['POST', '/api/contact-activities', { contact_id: ids.contact.id, summary: 'X', property_id: place.id }],
      ['POST', '/api/contact-activities', { contact_id: ids.contact.id, summary: 'X', deal_id: ids.deal.id }],
    ];
    for (const [m, u, b] of refused) expect([400, 403], `${m} ${u}`).toContain((await call(m, u, b, member)).status);
    expect((await call('POST', '/api/contact-activities', { contact_id: ids.contact.id, summary: 'Called about the boiler', property_id: myPlace.id }, member)).status).toBe(201);
    expect((await call('POST', '/api/projects', { entity_id: mine.id, property_id: myPlace.id, name: 'Bathroom' }, member)).status).toBe(201);
  });
});

describe('guessing and flooding', () => {
  it('counts every password guess, even a burst sent at once', async () => {
    const guess = (email) => call('POST', '/api/auth/login', { email, password: 'not-the-password' });
    const burst = await Promise.all(Array.from({ length: 40 }, () => guess('member@example.test')));
    expect(burst.filter((r) => r.status === 401)).toHaveLength(10);
    expect((await call('POST', '/api/auth/login', { email: 'member@example.test', password: PASSWORD })).status).toBe(429);
    // Trying many emails from one address runs out too.
    const many = await Promise.all(Array.from({ length: 120 }, (_, i) => guess(`someone${i}@example.test`)));
    expect(many.some((r) => r.status === 429)).toBe(true);
  }, 60000);

  it('does not let one IP lock out sign-in for the same email from another IP', async () => {
    const attempt = (remoteAddress, password) => app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress,
      payload: { email: 'member@example.test', password },
    });
    for (let i = 0; i < 10; i += 1) {
      expect((await attempt('198.51.100.11', 'wrong-password')).statusCode).toBe(401);
    }
    expect((await attempt('198.51.100.11', PASSWORD)).statusCode).toBe(429);
    expect((await attempt('198.51.100.12', PASSWORD)).statusCode).toBe(200);
  }, 60000);

  it('separates login buckets by X-Forwarded-For when trustProxy is enabled', async () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('loopback')).toBe('loopback');

    const proxied = await build(db, { trustProxy: true });
    try {
      const attempt = (ip, password) => proxied.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': ip },
        payload: { email: 'member@example.test', password },
      });
      for (let i = 0; i < 10; i += 1) {
        expect((await attempt('203.0.113.10', 'wrong-password')).statusCode).toBe(401);
      }
      expect((await attempt('203.0.113.10', PASSWORD)).statusCode).toBe(429);
      expect((await attempt('203.0.113.11', PASSWORD)).statusCode).toBe(200);
    } finally {
      await proxied.close();
    }
  }, 60000);

  it('lets only one person become the first owner', async () => {
    const fresh = await connectMemory();
    await migrate(fresh);
    const other = await build(fresh);
    const tries = await Promise.all([1, 2, 3].map((n) => other.inject({ method: 'POST', url: '/api/auth/setup', payload: { email: `a${n}@example.test`, name: 'A', password: PASSWORD } })));
    expect(tries.map((r) => r.statusCode).sort()).toEqual([201, 409, 409]);
    await other.close();
    await fresh.close();
  }, 60000);

  it('stops reading an Office file that unpacks without end', () => {
    const data = deflateRawSync(Buffer.alloc(25 * 1024 * 1024));
    const local = Buffer.alloc(30);
    const entries = Array.from({ length: 50 }, (_, i) => {
      const name = Buffer.from(`xl/worksheets/sheet${i + 1}.xml`);
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(8, 10); h.writeUInt32LE(data.length, 20); h.writeUInt16LE(name.length, 28);
      return Buffer.concat([h, name]);
    });
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(50, 10); end.writeUInt32LE(30 + data.length, 16);
    const parts = [...openZip(Buffer.concat([local, data, ...entries, end])).values()];
    expect(() => parts.forEach((read) => read())).toThrow('Too large to read');
  });

  it('answers made-up record types with not found', async () => {
    for (const t of ['constructor', '__proto__', 'toString']) expect((await call('GET', `/api/${t}`, undefined, owner)).status).toBe(404);
  });
});

describe('the automation token', () => {
  it('can stop messages going out, but not start them again or loosen the limits', async () => {
    expect((await call('PUT', '/api/settings/kill-switch', { enabled: true }, ROBOT)).status).toBe(200);
    for (const [m, u, b] of [['PUT', '/api/settings/kill-switch', { enabled: false }], ['PUT', '/api/settings/limits', { maxCallsPerDay: 999 }], ['PUT', '/api/settings/triage', { rules: [] }], ['PUT', '/api/hermes/connections/x/key', { key: 'x' }],
      ['PUT', '/api/config/settings/recipe_kill_switch', { value: { enabled: false } }], ['PUT', '/api/config/settings/recipe_limits', { value: {} }], ['POST', '/api/recipes/settings/telegram/test', { telegramChatId: '9', telegramBotToken: '1:a' }]])
      expect((await call(m, u, b, ROBOT)).status, u).toBe(403);
    expect((await call('PUT', '/api/settings/kill-switch', { enabled: false }, owner)).status).toBe(200);
    await call('PATCH', `/api/contacts/${ids.contact.id}`, { do_not_call: true }, ROBOT);
    expect((await call('PATCH', `/api/contacts/${ids.contact.id}`, { do_not_call: false }, ROBOT)).status).toBe(403);
    expect((await call('PATCH', `/api/contacts/${ids.contact.id}`, { do_not_call: false }, owner)).status).toBe(200);
  });

  it('can’t sign its changes with a person’s name', async () => {
    const as = async (name) => { await call('PATCH', `/api/contacts/${ids.contact.id}`, { notes: name }, ROBOT, { 'x-actor': name }); return (await db.query('SELECT actor FROM audit_log ORDER BY id DESC LIMIT 1')).rows[0].actor; };
    expect(await as('owner@example.test')).toBe('automation');
    expect(await as('agent: Claude')).toBe('automation');
    expect(await as('n8n')).toBe('n8n');
  });
});
