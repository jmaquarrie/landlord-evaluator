import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { compare } from '../../src/lib/finance/planner.js';
import { applyChanges, newPlan, planInput } from '../../src/lib/strategyPlan.js';

let db; let app; let owner; let member; let manager; let ids; const asked = []; let answers = [];
const call = async (method, url, payload, token = owner) => {
  const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
  return { status: r.statusCode, body: r.json() };
};
const ok = async (...a) => { const r = await call(...a); if (r.status > 299) throw new Error(`${a[1]} ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const start = async (extra = {}) => {
  const made = await buildApp({ db, attachmentsDir: '/tmp/nectar-strategy-test', fetchImpl: async (_url, o) => { asked.push(JSON.parse(o.body)); return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answers.shift()) } }] })); }, agent: { env: extra } });
  await made.ready();
  return made;
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await start({ ASK_AI_URL: 'http://ai.test/v1', ASK_AI_MODEL: 'm' });
  owner = (await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { name: 'Owner', email: 'owner@example.com', password: 'password1234' } })).json().token;
  const mine = await ok('POST', '/api/entities', { name: 'Joint', kind: 'joint', cash_balance: 4000, cash_balance_on: '2026-12-01' });
  const co = await ok('POST', '/api/entities', { name: 'Example Ltd', kind: 'ltd_company' });
  const empty = await ok('POST', '/api/properties', { entity_id: mine.id, name: '7 Example Road', postcode: 'ZZ1 1AA', status: 'owned', beds: 3, purchase_price: 200000, acquired_on: '2017-05-01' });
  const let_ = await ok('POST', '/api/properties', { entity_id: co.id, name: '12 Sample Street', postcode: 'FY3 9AA', status: 'owned', beds: 2, purchase_price: 67000, acquired_on: '2024-03-30' });
  await ok('POST', '/api/valuations', { property_id: empty.id, valued_on: '2026-11-01', amount: 300000, source: 'estimate' });
  await ok('POST', '/api/tenancies', { property_id: empty.id, tenants: ['A'], status: 'ended', start_on: '2024-01-01', ended_on: '2026-11-30', rent: 1400, rent_frequency: 'monthly' });
  await ok('POST', '/api/tenancies', { property_id: let_.id, tenants: ['B'], status: 'current', start_on: '2024-05-01', rent: 795, rent_frequency: 'monthly' });
  await ok('POST', '/api/loans', { entity_id: mine.id, property_id: empty.id, lender: 'Sample Bank', balance: 100000, rate: 5, fixed_until: '2099-03-01', revert_rate: 7, repayment_type: 'interest_only' });
  await ok('POST', '/api/loans', { entity_id: mine.id, property_id: empty.id, lender: 'Second Bank', balance: 20000, rate: 8 });
  await ok('POST', '/api/deals', { id: 'd1', stage: 'Lead', data: { id: 'd1', address: 'Alpha Avenue', postcode: 'FY3 9AB', beds: 3, askingPrice: 90000 } });
  await ok('POST', '/api/deals', { id: 'd2', stage: 'Dropped', data: { id: 'd2', address: 'Beta Road', postcode: 'FY3 9AB', beds: 3, askingPrice: 90000 } });
  ids = { empty: empty.id, let_: let_.id };
  await ok('POST', '/api/users', { name: 'Member', email: 'member@example.com', password: 'password1234', role: 'member', entity_access: [{ entity_id: co.id, access: 'edit' }] });
  await ok('POST', '/api/users', { name: 'Robin', email: 'robin@example.com', password: 'password1234', role: 'manager', areas: ['finance'] });
  const login = async (email) => (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'password1234' } })).json().token;
  member = await login('member@example.com'); manager = await login('robin@example.com');
});
afterAll(() => app.close());

describe('what a plan starts from', () => {
  it('reads homes, loans, cash and deals from the records', async () => {
    const { records } = await ok('GET', '/api/strategy');
    const h = records.homes.find((x) => x.id === ids.empty);
    expect(h).toMatchObject({ value: 300000, rent: 1400, empty: true, company: false, loan: 120000, after: 0.07, fixedUntil: '2099-03-01', beds: 3, area: 'ZZ1' });
    expect(h.rate).toBeCloseTo(0.055);
    expect(records.homes.find((x) => x.id === ids.let_)).toMatchObject({ rent: 795, empty: false, loan: 0, company: true, area: 'FY3' });
    expect(records.cash).toMatchObject({ total: 4000, missing: ['Example Ltd'] });
    expect(records.deals.map((d) => d.id)).toEqual(['d1']);
    expect(records.startAreas[0]).toBe('FY3');
    expect(records.defaults).toMatchObject({ rate: 0.052, growth: 0.03, reserve: 18350, icrPersonal: 1.45 });
    expect(records.defaults.costs).toBeGreaterThan(0.24);
    expect(compare(planInput(newPlan(records.start), records)).all.buy.end.net).toBeGreaterThan(200000);
  });
});

describe('plans in your account', () => {
  it('keeps the one on screen for each person', async () => {
    await ok('PUT', '/api/strategy/current', { plan: { start: '2026-12', own: { cash: 1 } } });
    await ok('PUT', '/api/strategy/current', { plan: { start: '2026-12', own: { cash: 2 } } });
    expect((await call('PUT', '/api/strategy/current', { plan: { own: { cash: 3 } }, revision: 1 })).status).toBe(409);
    expect((await ok('GET', '/api/strategy')).current.own.cash).toBe(2);
    expect((await ok('GET', '/api/strategy', undefined, manager)).current).toBeNull();
    expect((await call('PUT', '/api/strategy/current', { plan: 'x' })).status).toBe(400);
    expect((await call('PUT', '/api/strategy/current', { plan: { a: 'x'.repeat(70000) } })).status).toBe(400);
  });
  it('saves, changes and deletes scenarios, each in the history', async () => {
    const a = await ok('POST', '/api/strategy/plans', { name: ' Bold  one ', plan: { own: { risk: 'bold' } } });
    expect(a.name).toBe('Bold one');
    expect((await call('POST', '/api/strategy/plans', { name: 'bold ONE', plan: {} })).status).toBe(409);
    expect((await call('POST', '/api/strategy/plans', { name: ' ', plan: {} })).status).toBe(400);
    expect((await ok('PUT', `/api/strategy/plans/${a.id}`, { name: 'Bolder' })).plan).toEqual({ own: { risk: 'bold' } });
    expect((await call('PUT', `/api/strategy/plans/${a.id}`, { name: 'Mine now' }, manager)).status).toBe(404);
    expect((await call('DELETE', `/api/strategy/plans/${a.id}`, undefined, manager)).status).toBe(404);
    await ok('DELETE', `/api/strategy/plans/${a.id}`);
    expect((await ok('GET', '/api/strategy')).plans).toEqual([]);
    expect((await db.query("SELECT action FROM audit_log WHERE record_type = 'strategy_plan' ORDER BY id")).rows.map((r) => r.action)).toEqual(['create', 'update', 'delete']);
  });
});

describe('who may have it', () => {
  it('is for owners, and managers with Finance, who see deals only with Deals', async () => {
    expect((await call('GET', '/api/strategy', undefined, member)).status).toBe(403);
    expect((await call('POST', '/api/strategy/ask', { question: 'x', facts: {} }, member)).status).toBe(403);
    expect((await ok('GET', '/api/strategy', undefined, manager)).records.deals).toBeNull();
  });
});

describe('asking', () => {
  const facts = { cash: '£10,000', until: 2036, homes: [{ id: 'h', name: '7 Example Road' }] };
  it('passes back words and changes, which the browser checks', async () => {
    answers = [{ reply: 'Adding £20,000 in June brings the first house forward.', changes: [{ type: 'extra', month: '2027-06', amount: 20000 }, 'junk', { type: 'delete' }] }];
    const r = await ok('POST', '/api/strategy/ask', { question: 'I am getting 20,000 in June', facts });
    expect(r.reply).toContain('£20,000');
    const { records } = await ok('GET', '/api/strategy');
    expect(applyChanges(newPlan('2026-12'), r.changes, { ...records, start: '2026-12' }).done).toEqual(['Add £20,000 in Jun 2027']);
  });
  it('sends back a figure it was never given once, then leaves the words out', async () => {
    answers = [{ reply: 'You will have £987,654.', changes: [] }, { reply: 'You will have £987,654.', changes: [] }]; asked.length = 0;
    expect(await ok('POST', '/api/strategy/ask', { question: 'How much?', facts })).toEqual({ ai: true, reply: null, changes: [] });
    expect(asked).toHaveLength(2);
    expect(asked[1].messages[0].content).toContain('refused');
  });
  it('says so when no AI is set up', async () => {
    const plain = await start({});
    const r = await plain.inject({ method: 'POST', url: '/api/strategy/ask', payload: { question: 'Hello', facts }, headers: { authorization: `Bearer ${owner}` } });
    expect(r.json()).toEqual({ ai: false, reply: null, changes: [] });
    await plain.close();
  });
});
