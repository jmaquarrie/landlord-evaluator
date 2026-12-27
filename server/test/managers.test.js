// Managers: people an owner gives chosen areas of the app (src/lib/areas.js). Every address is tried with
// one area at a time, so nothing from another area can come back through a page that mixes them.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { ruleFor } from '../src/domain/areaRules.js';
import { AREA_IDS } from '../../src/lib/areas.js';

const PASSWORD = 'a-long-enough-password';
const PRICE = 987654;
const soon = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
let db, app, dir, owner, manager, managerId;
const ids = {};
const call = async (method, url, payload, token = manager) => {
  const res = await app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* not JSON */ }
  return { status: res.statusCode, body, raw: res.body };
};
const make = async (url, body) => { const r = await call('POST', url, body, owner); expect(r.status, `${url} ${r.raw}`).toBeLessThan(300); return r.body; };
const give = async (areas) => expect((await call('PATCH', `/api/users/${managerId}`, { areas }, owner)).status).toBe(200);

// Each area's records carry its own mark. The names every page may show carry none.
beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'managers-'));
  app = await buildApp({ db, attachmentsDir: path.join(dir, 'files'), apiToken: 'test-automation-token', agent: { notify: null, askAi: null, env: {} }, fetchImpl: async () => new Response('{}') });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD }, null)).body.token;
  const entity = ids.entity = await make('/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company', notes: 'ZZowners', cash_balance: 5, accounts_due: soon(5) });
  const place = ids.property = await make('/api/properties', { name: '12 Sample Street', entity_id: entity.id, purchase_price: PRICE, acquired_on: '2020-01-01' });
  const link = { entity_id: entity.id, property_id: place.id };
  ids.person = await make('/api/people', { name: 'ZZowners Sam', other_income: 100 });
  await make('/api/entity-shares', { entity_id: entity.id, person_id: ids.person.id, share: 1, effective_from: '2020-01-01' });
  ids.project = await make('/api/projects', { ...link, name: 'ZZwork project' });
  ids.task = await make('/api/tasks', { project_id: ids.project.id, name: 'ZZwork task', due_on: soon(0) });
  ids.tenancy = await make('/api/tenancies', { property_id: place.id, tenants: ['ZZproperties T'], rent: 700, start_on: '2025-01-01' });
  ids.compliance = await make('/api/compliance', { property_id: place.id, rule_key: 'epc', next_due: soon(3), notes: 'ZZproperties' });
  ids.loan = await make('/api/loans', { ...link, lender: 'ZZfinance Bank', balance: 5, fixed_until: soon(10) });
  ids.insurance = await make('/api/insurance', { ...link, insurer: 'ZZfinance Insurer', renews_on: soon(4) });
  ids.ledger = await make('/api/ledger', { ...link, date: soon(-3), amount: 50, category: 'Rent', description: 'ZZfinance' });
  ids.valuation = await make('/api/valuations', { property_id: place.id, valued_on: '2026-01-01', amount: 1000, notes: 'ZZfinance' });
  ids.deal = await make('/api/deals', { stage: 'Lead', data: { id: 'd1', address: 'ZZdeals Road', stage: 'Lead' } });
  ids.viewing = await make('/api/viewings', { title: 'ZZcalendar viewing', scheduled_for: new Date(Date.now() + 3600000).toISOString() });
  ids.contact = await make('/api/contacts', { name: 'Shared contact', email: 'zzcontacts@example.test', phone: '07700900123', notes: 'ZZcontacts', next_follow_up_on: soon(0) });
  await make('/api/contact-activities', { contact_id: ids.contact.id, summary: 'ZZcontacts rang' });
  ids.call = await make('/api/calls/log-manual', { contact_id: ids.contact.id, property_id: place.id, direction: 'inbound', summary: 'ZZcalls summary', status: 'completed', durationSec: 60 });
  ids.recipe = await make('/api/recipes', { name: 'ZZrecipes recipe', trigger: { kind: 'manual' }, steps: [{ id: 's1', type: 'log', name: 'Log', config: { text: 'x' } }] });
  await db.query(`INSERT INTO emails (id, message_id, mailbox, direction, from_address, from_name, to_addresses, subject, body_text, received_at, contact_id, property_id, needs_attention, attention_level, status)
    VALUES ('mail1', '<m1>', 'me@example.test', 'in', 'zzemail@example.test', 'ZZemail', '{me@example.test}', 'ZZemail subject', 'ZZemail body', now(), $1, $2, true, 'urgent', 'new')`, [ids.contact.id, place.id]);
  ids.email = { id: 'mail1' };
  await db.query("INSERT INTO captures (id, status, note) VALUES ('cap1', 'review', 'ZZscans')");
  ids.capture = { id: 'cap1' };
  for (const [area, type, id] of [['email', 'email', 'mail1'], ['finance', 'loan', ids.loan.id], ['work', 'project', ids.project.id], ['properties', 'property', place.id], ['contacts', 'contact', ids.contact.id], ['scans', 'capture', 'cap1']]) {
    await db.query(`INSERT INTO attachments (id, record_type, record_id, filename, mime, storage, storage_key, text_content, search) VALUES ($1, $2, $3, $4, 'text/plain', 'link', $1, $4, to_tsvector('english', $4))`, [`att-${area}`, type, id, `ZZ${area}.txt`]);
  }
  for (const [area, kind] of [['email', 'email'], ['finance', 'payment'], ['calls', 'call'], ['work', 'task'], ['owner', 'other']]) {
    await db.query(`INSERT INTO approvals (id, kind, title, payload, requested_by, executor) VALUES ($1, $2, $3, '{}', 'test', 'n8n')`, [`ap-${area}`, kind, `ZZ${area} decision`]);
  }
  await db.query("INSERT INTO settings (key, value) VALUES ('recipe_providers', '{\"note\":\"ZZsettings\"}') ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value");
  managerId = (await make('/api/users', { email: 'manager@example.test', name: 'Manager', password: PASSWORD, role: 'manager', areas: ['work'] })).id;
  manager = (await call('POST', '/api/auth/login', { email: 'manager@example.test', password: PASSWORD }, null)).body.token;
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
    if (url.startsWith('/api/')) for (const method of (m[3] || '').split(', ').filter((x) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(x))) out.push([method, url]);
  }
  return out;
}
const TYPES = ['people', 'entities', 'entity-shares', 'properties', 'property-ownership', 'deals', 'contacts', 'companies', 'contact-activities', 'viewings', 'record-links', 'projects', 'tasks', 'loans', 'insurance', 'compliance', 'project-budget', 'valuations', 'tenancies', 'ledger', 'goals', 'feedback', 'automation-rules'];
const filled = (url) => [...new Set(Object.entries(ids).flatMap(([type, r]) => {
  const u = url.replace(':recordType', type).replace(/:(id|\w+Id)\b/g, r.id);
  return /\/api\/:type/.test(u) ? TYPES.map((t) => u.replace(':type', t)) : [u.replace(':type', type).replace(/:\w+/g, 'x').replace('*', '')];
}).concat(/attachments\/file/.test(url) ? ['email', 'finance', 'work', 'properties', 'contacts', 'scans'].map((a) => url.replace(':id', `att-${a}`)) : [], /approvals\/:id/.test(url) ? ['email', 'finance', 'calls', 'work', 'owner'].map((a) => url.replace(':id', `ap-${a}`)) : []))];

describe('managers', () => {
  it('has a rule for every address, so a new one can’t be forgotten', () => {
    expect(routes().filter(([m, u]) => ruleFor(m, u) === undefined).map((r) => r.join(' '))).toEqual([]);
  });

  it('gets nothing from an area that isn’t switched on, through any address', async () => {
    // Addresses only an owner may use are tried in the next test.
    const all = routes().filter(([m, u]) => m === 'GET' && u !== '/api/events' && ruleFor(m, u) !== 'owner');
    const urls = [...new Set(all.flatMap(([, u]) => filled(u).flatMap((x) => (u.includes('/:id') ? [x] : [x, `${x}?q=ZZ&ids=loans:debt,tasks:week&includeDismissed=true`]))))];
    // Who an email or call is with shows, and planning names what the money is for. Settings says so.
    const shown = (area, from, url) => area === 'finance' && ['owners', 'work', 'deals'].includes(from) && /^\/api\/(investor$|investor\?|reports\/)/.test(url);
    const wrong = [];
    for (const area of [null, ...AREA_IDS]) {
      await give(area ? [area] : []);
      const seen = new Set();
      for (const url of urls) {
        if (area === 'email' && url.startsWith('/api/email/changes')) continue; // it waits 25 seconds for new mail
        const r = await call('GET', url);
        if (r.status >= 500) wrong.push(`${area}: ${r.status} ${url}`);
        const sent = r.body?.publicKey ? r.raw.replace(r.body.publicKey, '') : r.raw; // random letters for phone alerts, which can hold "zz" by chance
        const raw = ['email', 'calls', 'recipes'].includes(area) ? sent.replaceAll('zzcontacts@example.test', '') : sent;
        for (const mark of new Set(raw.match(/ZZ[a-z]+/gi) || [])) {
          const from = mark.slice(2).toLowerCase();
          seen.add(from);
          if (from !== area && r.status < 400 && !shown(area, from, url)) wrong.push(`${area}: ${mark} in ${url}`);
        }
        if (r.raw.includes(String(PRICE)) && area !== 'finance') wrong.push(`${area}: price in ${url}`);
      }
      if (area) expect([...seen], `${area} sees its own`).toContain(area);
    }
    expect(wrong).toEqual([]);
  }, 300000);

  it('doesn’t get the summary of the month, which reads across every area (F-603)', async () => {
    await give(['finance']);
    expect((await call('GET', '/api/review/month-so-far')).status).toBe(403);
    expect((await call('POST', '/api/review/month-so-far', {})).status).toBe(403);
    expect((await call('GET', '/api/review/month-so-far', undefined, owner)).status).toBe(200);
  });

  it('can’t change anything outside its areas, or any setting with every area on', async () => {
    const tables = ['entities', 'properties', 'projects', 'tasks', 'tenancies', 'loans', 'insurance_policies', 'compliance_items', 'ledger_lines', 'valuations', 'deals', 'viewings', 'people', 'contacts', 'users', 'settings', 'recipes', 'approvals', 'attachments', 'mcp_keys', 'record_links', 'emails', 'call_records', 'automation_rules', 'field_definitions', 'pipelines', 'templates', 'lists'];
    const snapshot = async () => { const out = {}; for (const t of tables) out[t] = (await db.query(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM ${t} t`)).rows[0].h; return out; };
    await give([]);
    const before = await snapshot();
    const body = { name: 'X', title: 'X', text: 'X', value: {}, decision: 'approve', role: 'owner', areas: AREA_IDS, entity_id: ids.entity.id, property_id: ids.property.id, project_id: ids.project.id };
    for (const [method, u] of routes()) {
      if (method === 'GET' || /^\/api\/auth\//.test(u)) continue;
      for (const url of filled(u)) await call(method, url, method === 'DELETE' ? undefined : body);
    }
    expect(await snapshot()).toEqual(before);

    await give(AREA_IDS);
    const wrong = [];
    for (const [method, u] of routes()) if (ruleFor(method, u) === 'owner') {
      if (/callback|webhooks\/telegram|feed\/:file|signed/.test(u)) continue; // open to anyone, with their own secret
      for (const url of filled(u)) { const r = await call(method, url, method === 'GET' || method === 'DELETE' ? undefined : body); if (r.status !== 403) wrong.push(`${r.status} ${method} ${url}`); }
    }
    expect(wrong).toEqual([]);
    for (const [m, u, b] of [
      ['GET', '/api/users'], ['PATCH', `/api/users/${managerId}`, { role: 'owner' }], ['PUT', '/api/config/settings/email', { value: {} }], ['PUT', '/api/settings/providers', {}], ['GET', '/api/settings/providers'],
      ['POST', '/api/mcp/keys', { name: 'x' }], ['GET', '/api/history'], ['GET', '/api/domain'], ['POST', '/api/field-definitions', { key: 'x' }], ['PATCH', '/api/automation-rules/x', {}], ['PUT', '/api/config/lists/x', {}],
      ['POST', '/api/hermes/chat', { message: 'x' }], ['GET', '/api/hermes/n8n-proxy/'], ['POST', '/api/approvals/ap-owner/decide', { decision: 'approve' }], 
    ]) expect((await call(m, u, b)).status, `${m} ${u}`).toBe(403);
    expect(Object.keys((await call('GET', '/api/config/settings')).body)).not.toContain('recipe_providers');
  }, 120000);

  it('works as the owner does inside an area', async () => {
    await give(['work', 'properties']);
    const task = await call('POST', '/api/tasks', { project_id: ids.project.id, name: 'Book the plumber' });
    expect(task.status).toBe(201);
    expect((await call('PATCH', `/api/tasks/${task.body.id}`, { name: 'Book a plumber' })).status).toBe(200);
    expect((await call('DELETE', `/api/tasks/${task.body.id}`)).status).toBe(200);
    expect((await call('POST', '/api/contacts', { name: 'X' })).status).toBe(403);
    const me = (await call('GET', '/api/auth/me')).body;
    expect(me).toMatchObject({ isOwner: false, areas: ['work', 'properties'], user: { role: 'manager' } });
    // The audit trail names them, not the owner.
    expect((await db.query("SELECT actor FROM audit_log WHERE record_type = 'tasks' AND record_id = $1 LIMIT 1", [task.body.id])).rows[0].actor).toBe('manager@example.test');
  });

  it('can’t wipe the price it was not shown', async () => {
    await give(['properties']);
    const r = await call('PATCH', `/api/properties/${ids.property.id}`, { beds: 3, purchase_price: null });
    expect(r.status).toBe(200);
    expect(r.body).not.toHaveProperty('purchase_price');
    expect((await db.query('SELECT purchase_price, beds FROM properties WHERE id = $1', [ids.property.id])).rows[0]).toMatchObject({ purchase_price: PRICE, beds: 3 });
  });

  it('decides only what its areas cover, and a change takes effect at once', async () => {
    await give(['work']);
    expect((await call('GET', '/api/approvals')).body.map((a) => a.id)).toEqual(['ap-work']);
    expect((await call('POST', '/api/approvals/ap-finance/decide', { decision: 'reject' })).status).toBe(403);
    expect((await call('POST', '/api/approvals/ap-work/decide', { decision: 'reject' })).status).toBe(200);
    await give(['finance']);
    expect((await call('GET', '/api/tasks')).status).toBe(403);
    expect((await call('POST', '/api/approvals/ap-finance/decide', { decision: 'reject' })).status).toBe(200);
  });

  it('is set up only by an owner, with areas that exist', async () => {
    expect((await call('PATCH', `/api/users/${managerId}`, { areas: ['settings'] }, owner)).status).toBe(400);
    expect((await call('PATCH', `/api/users/${managerId}`, { role: 'admin' }, owner)).status).toBe(400);
    expect((await call('POST', '/api/users', { email: 'x@example.test', name: 'X', password: PASSWORD, role: 'manager', areas: ['work'] })).status).toBe(403);
  });
});
