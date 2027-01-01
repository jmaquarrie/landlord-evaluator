import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { weekKeyOf } from '../src/domain/review.js';

const PASSWORD = 'a-long-enough-password';
const todayIso = () => new Date().toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

let db, app, dir, owner, spouse, financeMgr, workMgr;
const ids = {};

const call = async (method, url, payload, token = owner) => {
  const res = await app.inject({
    method,
    url,
    payload,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null, raw: res.body };
};

const make = async (url, body) => {
  const r = await call('POST', url, body, owner);
  expect(r.status, `${url} ${r.raw}`).toBeLessThan(300);
  return r.body;
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'today-briefing-'));
  app = await buildApp({
    db,
    attachmentsDir: path.join(dir, 'files'),
    apiToken: 'test-token',
    agent: { notify: null, askAi: null, env: {} },
    fetchImpl: async () => new Response('{}'),
  });

  const on = todayIso();
  const ym = on.slice(0, 7);

  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD }, null)).body.token;
  await make('/api/users', { email: 'spouse@example.test', name: 'Spouse', password: PASSWORD, role: 'member' });
  spouse = (await call('POST', '/api/auth/login', { email: 'spouse@example.test', password: PASSWORD }, null)).body.token;

  await make('/api/users', { email: 'fin@example.test', name: 'Finance Mgr', password: PASSWORD, role: 'manager', areas: ['finance'] });
  financeMgr = (await call('POST', '/api/auth/login', { email: 'fin@example.test', password: PASSWORD }, null)).body.token;

  await make('/api/users', { email: 'work@example.test', name: 'Work Mgr', password: PASSWORD, role: 'manager', areas: ['work'] });
  workMgr = (await call('POST', '/api/auth/login', { email: 'work@example.test', password: PASSWORD }, null)).body.token;

  await call('PUT', '/api/config/settings/reserves', { value: { perEntityGbp: 10000 } });

  ids.ltd = (await make('/api/entities', { name: 'Sample Properties Ltd', kind: 'ltd_company', cash_balance: 50000, cash_balance_on: on })).id;
  ids.joint = (await make('/api/entities', { name: 'Personal Joint', kind: 'joint', cash_balance: 20000, cash_balance_on: on })).id;

  ids.propA = (await make('/api/properties', { name: '12 Sample Street', entity_id: ids.ltd, purchase_price: 200000, acquired_on: '2022-01-01', status: 'let' })).id;
  ids.propB = (await make('/api/properties', { name: '8 Park Avenue', entity_id: ids.joint, purchase_price: 180000, acquired_on: '2022-01-01', status: 'vacant' })).id;

  await make('/api/valuations', { property_id: ids.propA, valued_on: on, amount: 240000 });
  await make('/api/loans', { entity_id: ids.ltd, property_id: ids.propA, lender: 'Sample Bank', balance: 120000, rate: 4.5, fixed_until: addDays(on, 25) });

  // Active tenancy with rent arrears on propA
  ids.tenancyA = (await make('/api/tenancies', { property_id: ids.propA, tenants: ['Secret Tenant Name'], rent: 1000, rent_frequency: 'monthly', start_on: '2024-01-01' })).id;
  await db.query(
    `INSERT INTO rent_ledger_entries (id, entity_id, property_id, tenancy_id, period_month, due_on, expected_amount, received_amount, agent_fee_amount, deductions_amount, net_expected, net_received, status)
     VALUES ('rl1', $1, $2, $3, $4, $5, 1000, 250, 0, 0, 1000, 250, 'arrears')`,
    [ids.ltd, ids.propA, ids.tenancyA, ym, addDays(on, -6)],
  );

  // Active project over budget on propA
  ids.project = (await make('/api/projects', { entity_id: ids.ltd, property_id: ids.propA, name: 'Secret Refurb Project' })).id;
  await make('/api/project-budget', { project_id: ids.project, category: 'Electrics', amount: 2000 });
  await make('/api/ledger', { entity_id: ids.ltd, property_id: ids.propA, project_id: ids.project, date: on, amount: -3200, category: 'Repairs', description: 'Rewire' });
  await make('/api/ledger', { entity_id: ids.ltd, property_id: ids.propA, date: on, amount: 1000, category: 'Rent', description: 'December rent' });

  // Accepted deal not yet started
  await make('/api/deals', { stage: 'Accepted', data: { id: 'd-acc', address: '17 Secret Station Road', stage: 'Accepted', buyerId: ids.ltd } });

  // Weekly summary for all entities
  await db.query(
    `INSERT INTO weekly_summaries (id, week_key, scope_type, scope_id, generated_at, summary, metrics)
     VALUES ('ws1', $1, 'all', '', now(), 'Portfolio rent sits at £1,000 booked so far.', '{}')`,
    [weekKeyOf()],
  );
}, 60000);

afterAll(async () => {
  await app.close();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe('GET /api/today/briefing', () => {
  it('returns unified figures, runway, properties, cashflow, watchlist and weekly summary for Household', async () => {
    const r = await call('GET', '/api/today/briefing');
    expect(r.status).toBe(200);
    const b = r.body;

    expect(b.scope).toEqual({ type: 'all', id: '', label: 'All entities' });
    expect(b.entities).toHaveLength(2);
    expect(b.totals.bankCash).toBe(70000);
    expect(b.totals.reserve).toBe(21000); // 5% of 240k and of 180k
    expect(b.totals.propertyCount).toBe(2);
    expect(b.occupancy).toEqual({ total: 2, let: 1, vacant: [{ id: ids.propB, name: '8 Park Avenue' }] });
    expect(b.totals.equity).toBe(300000); // (240k - 120k) + 180k
    expect(b.totals.value).toBe(420000);
    expect(b.totals.debt).toBe(120000);

    expect(b.profit).toBe(-2200);
    expect(b.rent.contributions.reduce((sum,e)=>sum+e.rent,0)).toBe(0);
    expect(b.rent.contributions.reduce((sum,e)=>sum+e.profit,0)).toBe(-2200);
    expect(b.rent.planned).toBe(1000);
    expect(b.rent.finance).toBeNull();
    expect(b.rent.byEntity).toEqual([{
      id: ids.ltd, name: 'Sample Properties Ltd', expected: 1000, received: 250,
      homes: [{ id: ids.propA, name: '12 Sample Street', expected: 1000, received: 250 }],
    }]);
    expect(b.rent).toMatchObject({ expected: 1000, received: 250, arrears: 750, arrearsCount: 1, entryCount: 1, collectedPct: 25 });
    expect(b.cashflow.months).toHaveLength(3);
    expect(b.cashflow.current).toMatchObject({ income: 1000, costs: 3200, net: -2200 });
    expect(b.weekly.hasCurrentWeek).toBe(true);
    expect(b.weekly.summary.summary).toContain('£1,000');

    const kinds = b.watchlist.map((w) => w.kind);
    expect(kinds).toContain('arrears');
    expect(kinds).toContain('budget');
    expect(kinds).toContain('loan');
    expect(kinds).toContain('vacant');
    expect(kinds).toContain('deal');
    expect(r.raw).not.toContain('Secret Tenant Name');
  });

  it('scopes properly to one entity and one property', async () => {
    const ent = await call('GET', `/api/today/briefing?entity_id=${ids.ltd}`);
    expect(ent.status).toBe(200);
    const empty = await call('GET', '/api/today/briefing?entity_id=' + ids.joint);
    expect(empty.body.rent.finance).toBeNull();
    expect(empty.body.rent.byEntity).toEqual([]);
    expect(ent.body.rent.byEntity.map(e => e.id)).toEqual([ids.ltd]);
    expect(ent.body.scope.type).toBe('entity');
    expect(ent.body.entities).toHaveLength(1);
    expect(ent.body.properties.map((p) => p.property_id)).toEqual([ids.propA]);
    expect(ent.body.watchlist.some((w) => w.kind === 'vacant')).toBe(false);

    const prop = await call('GET', `/api/today/briefing?property_id=${ids.propA}`);
    expect(prop.status).toBe(200);
    expect(prop.body.scope).toEqual({ type: 'property', id: ids.propA, label: '12 Sample Street' });
    expect(prop.body.properties).toHaveLength(1);
    expect(prop.body.cashflow.months).toHaveLength(3);
    expect(prop.body.cashflow.current).toMatchObject({ income: 1000, costs: 3200, net: -2200 });
    expect(prop.body.watchlist.some((w) => w.kind === 'deal')).toBe(false);
  });

  it('enforces owner and manager area rules without leaking cross-area names', async () => {
    expect((await call('GET', '/api/today/briefing', null, spouse)).status).toBe(403);
    expect((await call('GET', '/api/today/briefing', null, workMgr)).status).toBe(403);

    const fin = await call('GET', '/api/today/briefing', null, financeMgr);
    expect(fin.status).toBe(200);
    expect(fin.raw).not.toContain('Secret Refurb Project');
    expect(fin.raw).not.toContain('17 Secret Station Road');
    expect(fin.raw).not.toContain('Secret Tenant Name');
    expect(fin.body.watchlist.map((w) => w.kind)).toContain('arrears');
    expect(fin.body.watchlist.map((w) => w.kind)).toContain('loan');
    expect(fin.body.watchlist.map((w) => w.kind)).not.toContain('budget');
    expect(fin.body.watchlist.map((w) => w.kind)).not.toContain('deal');
    expect(fin.body.watchlist.map((w) => w.kind)).not.toContain('vacant');
  });
});

describe('GET /api/reports/project-costs', () => {
  it('gives each open project its estimate, spend and what it still needs, the same sum as Today', async () => {
    const extra = await make('/api/projects', { entity_id: ids.joint, name: 'New roof' });
    await make('/api/project-budget', { project_id: extra.id, category: 'Roof', amount: 8000 });
    const bare = await make('/api/projects', { entity_id: ids.joint, name: 'Not priced yet' });
    const r = (await call('GET', '/api/reports/project-costs')).body;
    expect(r.projects.map((p) => p.name)).toEqual(['New roof', 'Not priced yet', 'Secret Refurb Project']);
    expect(r.projects[0]).toMatchObject({ works: 8000, estimate: 8000, spent: 0, needed: 8000, over: 0, unpriced: false });
    expect(r.projects[1]).toMatchObject({ unpriced: false, works: 0, estimate: 0, needed: 0 });
    expect(r.projects[2]).toMatchObject({ estimate: 2000, spent: 3200, over: 1200, needed: 0 });
    expect(r.totals).toEqual({ count: 3, unpriced: 0, estimate: 10000, spent: 3200, needed: 8000 });
    expect((await call('GET', '/api/today/briefing')).body.totals.committed).toBe(8000);
    expect((await call('GET', '/api/today/briefing')).body.totals.hasIncompleteCosts).toBe(false);
    expect((await call('GET', `/api/reports/project-costs?entity_id=${ids.ltd}`)).body.totals.count).toBe(1);
    const closedBudget = (await call('PATCH', `/api/projects/${extra.id}`, { stage: 'Completed' })).body;
    const b = (await call('GET', `/api/projects/${closedBudget.id}/budget`)).body;
    expect(b.closed).toBe(true);
    expect(b.totals.budget).toBe(b.totals.actual);
    expect(b.totals.remaining).toBe(0);
    await call('DELETE', `/api/projects/${extra.id}`); await call('DELETE', `/api/projects/${bare.id}`);
  });
  it('keeps project names from someone who only has Finance, and all of it from someone who only has Work', async () => {
    const r = await call('GET', '/api/reports/project-costs', undefined, financeMgr);
    expect(r.body.projects).toBeNull();
    expect(r.raw).not.toContain('Secret');
    expect((await call('GET', '/api/reports/project-costs', undefined, workMgr)).status).toBe(403);
  });
});

it('agrees with Portfolio on signed FreeAgent rent without counting manual receipts', async () => {
  await db.query("INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at) VALUES ($1, 'sandbox', 'x', 'x', now())", [ids.ltd]);
  const day = todayIso();
  for (const [category, amount] of [['Rental income', 800], ['Rent refund', -50], ['Interest', 30]]) {
    await db.query("INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue, source, flow) VALUES ($1,$2,$3,$4,$5,$6,'revenue','freeagent','income')",
      ['posting-' + amount, ids.ltd, ids.propA, day, amount, category]);
  }
  const briefing = await call('GET', '/api/today/briefing?entity_id=' + ids.ltd);
  const books = await call('GET', '/api/reports/books?entity_id=' + ids.ltd + '&from=' + day + '&to=' + day);
  expect(briefing.body.profit).toBe(780);
  expect(briefing.body.sources[0]).toMatchObject({id:ids.ltd, syncedAt:null});
  for (const [detail, expected] of [['rent',750], ['profit',780]]) {
    const result = await call('GET', `/api/reports/books?detail=${detail}&entity_id=${ids.ltd}&property_id=${ids.propA}&from=${day}&to=${day}`);
    expect(result.body.lines.reduce((total,l) => total + Number(l.amount), 0)).toBe(expected);
  }
  expect(briefing.body.rent.finance).toMatchObject({ received: 750, byEntity: [
    { id: ids.ltd, received: 750, homes: [{ id: ids.propA, received: 750 }] },
  ] });
  expect(briefing.body.rent.contributions[0]).toMatchObject({rent:750, equity:120000});
  expect(books.body.properties.find(p => p.property_id === ids.propA)).toMatchObject({rent:750, income:780});
});
