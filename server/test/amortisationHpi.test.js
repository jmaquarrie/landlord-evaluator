// Tests for loan amortisation schedules, HM Land Registry UK HPI caching/offline handling,
// save-as-index valuation, netWorth estimatedDebt, and access control.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';

const PASSWORD = 'a-long-enough-password';
let db, app, dir, owner, memberA, financeMgr, workMgr, entA, entB, propA, propB, loanA, failFetch = false;

const call = async (method, url, payload, token) => {
  const res = await app.inject({
    method,
    url,
    payload,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* text */ }
  return { status: res.statusCode, body };
};

const hpiResponse = () => ({
  result: {
    items: [
      { refMonth: '2026-06', housePriceIndex: 112.0, averagePrice: 300000 },
      { refMonth: '2025-06', housePriceIndex: 106.0, averagePrice: 285000 },
      { refMonth: '2024-06', housePriceIndex: 100.0, averagePrice: 270000 },
    ],
  },
});

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'hpi-test-'));
  app = await buildApp({
    db,
    attachmentsDir: dir,
    agent: { notify: null, askAi: null },
    fetchImpl: async () => {
      if (failFetch) throw new Error('offline');
      return new Response(JSON.stringify(hpiResponse()), { status: 200 });
    },
  });

  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD })).body.token;
  entA = (await call('POST', '/api/entities', { name: 'Entity A Ltd', kind: 'ltd_company' }, owner)).body;
  entB = (await call('POST', '/api/entities', { name: 'Entity B Ltd', kind: 'ltd_company' }, owner)).body;
  await call('POST', '/api/users', { email: 'membera@example.test', name: 'Member A', password: PASSWORD, role: 'member', access: [{ entity_id: entA.id, level: 'write' }] }, owner);
  memberA = (await call('POST', '/api/auth/login', { email: 'membera@example.test', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'fin@example.test', name: 'Fin Mgr', password: PASSWORD, role: 'manager', areas: ['finance'] }, owner);
  financeMgr = (await call('POST', '/api/auth/login', { email: 'fin@example.test', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'work@example.test', name: 'Work Mgr', password: PASSWORD, role: 'manager', areas: ['work'] }, owner);
  workMgr = (await call('POST', '/api/auth/login', { email: 'work@example.test', password: PASSWORD })).body.token;

  propA = (await call('POST', '/api/properties', { entity_id: entA.id, name: '12 Sample Street', nation: 'england', acquired_on: '2024-06-01', purchase_price: 200000 }, owner)).body;
  propB = (await call('POST', '/api/properties', { entity_id: entB.id, name: '34 Other Road', nation: 'england', acquired_on: '2024-06-01', purchase_price: 150000 }, owner)).body;

  loanA = (await call('POST', '/api/loans', {
    entity_id: entA.id,
    property_id: propA.id,
    lender: 'Sample Bank',
    balance: 150000,
    balance_as_of: '2025-01-01',
    rate: 5,
    revert_rate: 7,
    repayment_type: 'repayment',
    term_months: 300,
    erc_percent: 2,
    erc_until: '2027-06-01',
  }, owner)).body;
}, 60000);

afterAll(async () => {
  await app.close();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe('amortisation schedule & UK HPI', () => {
  it('returns amortisation schedule, live estimated balance, and ERC break-even', async () => {
    const res = await call('GET', `/api/loans/${loanA.id}/schedule?asOf=2026-01-01&months=24&newRate=4&fee=999`, undefined, owner);
    expect(res.status).toBe(200);
    expect(res.body.balanceIsEstimate).toBe(true);
    expect(res.body.estimatedBalance).toBeLessThan(150000);
    expect(res.body.schedule).toHaveLength(24);
    expect(res.body.breakEven.ercCost).toBeGreaterThan(0);

    const nw = (await call('GET', `/api/reports/net-worth?at=2026-01-01&entity_id=${entA.id}`, undefined, owner)).body;
    expect(nw.entities[0].debt).toBe(150000);
    expect(nw.entities[0].estimatedDebt).toBeLessThan(150000);
    expect(nw.entities[0].debtIsEstimate).toBe(true);
  });

  it('fetches, caches, handles unreachable HPI gracefully, and saves an index valuation', async () => {
    const est = await call('GET', `/api/properties/${propA.id}/hpi-estimate`, undefined, owner);
    expect(est.status).toBe(200);
    expect(est.body).toMatchObject({ unavailable: false, isEstimate: true, region: 'england', estimatedValue: 224000, changePct: 12 });

    // Cached on second read even if upstream is offline.
    failFetch = true;
    const cached = await call('GET', `/api/properties/${propA.id}/hpi-estimate`, undefined, owner);
    expect(cached.body.estimatedValue).toBe(224000);
    expect(cached.body.cached).toBe(true);

    // Uncached region while offline reports warning & unavailable cleanly (never invents numbers).
    const offline = await call('GET', `/api/properties/${propA.id}/hpi-estimate?region=scotland`, undefined, owner);
    expect(offline.body.unavailable).toBe(true);
    expect(offline.body.warning).toContain('unreachable');
    failFetch = false;

    const saved = await call('POST', `/api/properties/${propA.id}/hpi-estimate/save`, { region: 'england' }, owner);
    expect(saved.status).toBe(201);
    expect(saved.body.source).toBe('index');
    expect(Number(saved.body.amount)).toBe(224000);
  });

  it('enforces entity isolation and manager area rules', async () => {
    expect((await call('GET', `/api/properties/${propB.id}/hpi-estimate`, undefined, memberA)).status).toBe(403);
    expect((await call('GET', `/api/loans/${loanA.id}/schedule`, undefined, financeMgr)).status).toBe(200);
    expect((await call('GET', `/api/loans/${loanA.id}/schedule`, undefined, workMgr)).status).toBe(403);
    expect((await call('GET', `/api/properties/${propA.id}/hpi-estimate`, undefined, workMgr)).status).toBe(403);
  });
});
