// Valuations, LTV, equity and base cost.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let app;
const post = async (url, payload) => {
  const res = await app.inject({ method: 'POST', url, payload });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
const get = async (url) => JSON.parse((await app.inject({ method: 'GET', url })).body);

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('net worth', () => {
  it('values properties, works out LTV, equity, base cost and each person\'s share', async () => {
    const a = (await post('/api/people', { name: 'Person A' })).body;
    const b = (await post('/api/people', { name: 'Person B' })).body;
    const co = (await post('/api/entities', { name: 'Company B Ltd', kind: 'ltd_company', cash_balance: 5000 })).body;
    await post('/api/entity-shares', { entity_id: co.id, person_id: a.id, share: 0.5, kind: 'shareholding', effective_from: '2020-01-01' });
    await post('/api/entity-shares', { entity_id: co.id, person_id: b.id, share: 0.5, kind: 'shareholding', effective_from: '2020-01-01' });
    const p = (await post('/api/properties', { entity_id: co.id, name: '12 Sample Street', acquired_on: '2025-01-10', purchase_price: 120000, purchase_costs: 6000 })).body;
    const q = (await post('/api/properties', { entity_id: co.id, name: '7 Example Road', acquired_on: '2026-01-10' })).body;
    expect(q.id).toBeTruthy();
    await post('/api/loans', { entity_id: co.id, property_id: p.id, lender: 'Sample Bank', balance: 112500 });
    await post('/api/ledger', { property_id: p.id, date: '2025-03-01', amount: -24000, category: 'Refurbishment', capital_or_revenue: 'capital' });
    expect((await post('/api/valuations', { property_id: p.id, valued_on: '2025-06-01', amount: 150000, source: 'surveyor' })).status).toBe(201);
    await post('/api/valuations', { property_id: p.id, valued_on: '2099-01-01', amount: 999999 });
    expect((await post('/api/valuations', { property_id: p.id, valued_on: '2025-06-01', amount: 0 })).status).toBe(400);

    const r = await get('/api/reports/net-worth?at=2026-12-14');
    const e = r.entities[0];
    const prop = e.properties.find((x) => x.property_id === p.id);
    expect(prop).toMatchObject({ value: 150000, valueSource: 'surveyor', debt: 112500, equity: 37500, ltv: 75, baseCost: 150000, capitalSpend: 24000, gain: 0 });
    expect(e).toMatchObject({ value: 150000, debt: 112500, cash: 5000, equity: 42500, unvalued: ['7 Example Road'] });
    expect(r.persons.map((x) => x.equity)).toEqual([21250, 21250]);
    expect(r.household.equity).toBe(42500);

    // The balance sheet says the same, person by person, unless one owner was asked for.
    const bs = await get('/api/reports/balance-sheet?tax_year=2026');
    expect(bs.entities[0].properties.find((x) => x.property_id === p.id)).toMatchObject({ gain: 0, ltv: 75, equity: 37500 });
    expect(bs.persons.map((x) => [x.name, x.equity])).toEqual([['Person A', 21250], ['Person B', 21250]]);
    expect((await get(`/api/reports/balance-sheet?tax_year=2026&entity_id=${co.id}`)).persons).toEqual([]);
  });
});
