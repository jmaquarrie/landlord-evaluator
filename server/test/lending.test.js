// Lender pack and capital allocation planner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let app;
const post = async (url, payload) => JSON.parse((await app.inject({ method: 'POST', url, payload })).body);
const get = async (url) => {
  const res = await app.inject({ method: 'GET', url });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
let co;

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null });
  const a = await post('/api/people', { name: 'Person A' });
  co = await post('/api/entities', { name: 'Company B Ltd', kind: 'ltd_company', cash_balance: 25000 });
  await post('/api/entity-shares', { entity_id: co.id, person_id: a.id, share: 1, kind: 'shareholding', effective_from: '2020-01-01' });
  const p = await post('/api/properties', { entity_id: co.id, name: '12 Sample Street', postcode: 'AB1 2CD', acquired_on: '2024-01-01', purchase_price: 150000 });
  const q = await post('/api/properties', { entity_id: co.id, name: '7 Example Road', acquired_on: '2024-01-01', purchase_price: 100000 });
  await post('/api/valuations', { property_id: p.id, valued_on: '2026-06-01', amount: 200000, source: 'surveyor' });
  await post('/api/tenancies', { property_id: p.id, rent: 1200, start_on: '2025-01-01', status: 'current' });
  await post('/api/tenancies', { property_id: q.id, rent: 500, start_on: '2025-01-01', status: 'current' });
  await post('/api/loans', { entity_id: co.id, property_id: p.id, lender: 'Sample Bank', balance: 100000, rate: 5, fixed_until: '2028-01-01', erc: '3%', personal_guarantee_by: [a.id] });
  await post('/api/loans', { entity_id: co.id, property_id: q.id, lender: 'Sample Bank', balance: 70000, rate: 5 });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('lender pack', () => {
  it('lists each property with its loan, rent, payment and rental cover', async () => {
    const { status, body } = await get('/api/reports/lender-pack?at=2026-12-14');
    expect(status).toBe(200);
    const e = body.entities[0];
    const p = e.schedule.find((x) => x.name === '12 Sample Street');
    expect(p).toMatchObject({ postcode: 'AB1 2CD', value: 200000, debt: 100000, rent: 1200, payment: 416.67, icr: 288, ltv: 50 });
    expect(p.loans[0]).toMatchObject({ lender: 'Sample Bank', balance: 100000, fixed_until: '2028-01-01' });
    expect(e.totals).toMatchObject({ value: 300000, debt: 170000, rentMonthly: 1700, properties: 2 });
    expect(e.guarantees).toEqual([{ person: 'Person A', lender: 'Sample Bank', balance: 100000 }]);
    expect(e.owners).toEqual([{ name: 'Person A', share: 1 }]);
  });
});

describe('capital allocation planner', () => {
  it('adds cash above the reserve to equity each property could release', async () => {
    const { body } = await get('/api/reports/capital-plan?at=2026-12-14');
    const e = body.entities[0];
    expect(e).toMatchObject({ cash: 25000, reserve: 15000, cashAboveReserve: 10000, icrPercent: 125 });
    const p = e.properties.find((x) => x.name === '12 Sample Street');
    expect(p).toMatchObject({ maxLoan: 150000, limitedBy: 'ltv', release: 48500, worthIt: true, fixedUntil: '2028-01-01' });
    expect(p.notes.join(' ')).toMatch(/early repayment charge: 3%/);
    const q = e.properties.find((x) => x.name === '7 Example Road');
    expect(q).toMatchObject({ release: 3500, worthIt: false });
    expect(body.totals).toMatchObject({ cashAboveReserve: 10000, release: 48500, available: 58500, deals: 1 });
  });

  it('holds back what Settings says for each home, the same in the forecast', async () => {
    const put = (value) => app.inject({ method: 'PUT', url: '/api/config/settings/reserves', payload: { value } });
    const before = (await get('/api/config/settings')).body.reserves;
    expect(before).toMatchObject({ basis: 'percent', percent: 5, homes: {} });
    const [p] = (await get('/api/reports/capital-plan')).body.entities[0].properties.filter((x) => x.name === '12 Sample Street');
    expect((await put({ ...before, percent: 4, homes: { [p.property_id]: { basis: 'gbp', gbp: 3000 } } })).statusCode).toBe(200);
    const plan = (await get('/api/reports/capital-plan')).body.entities[0];
    expect(plan).toMatchObject({ reserve: 7000, cashAboveReserve: 18000 }); // £3,000 set, and 4% of £100,000
    expect((await get(`/api/reports/cashflow?entity_id=${co.id}`)).body[0].reserveTarget).toBe(7000);
    expect((await put({ percent: 120 })).statusCode).toBe(400);
    await put(before);
  });

  it('lets the rental cover test cap the loan and takes what-if overrides', async () => {
    const { body } = await get('/api/reports/capital-plan?at=2026-12-14&stressRatePercent=8&targetLtvPercent=80');
    const p = body.entities[0].properties.find((x) => x.name === '12 Sample Street');
    // 14,400 rent a year / 1.25 / 8% = 144,000, below 80% of 200,000
    expect(p).toMatchObject({ maxLoan: 144000, limitedBy: 'rent', release: 42500 });
    expect((await get('/api/reports/capital-plan?targetLtvPercent=120')).status).toBe(400);
  });
});
