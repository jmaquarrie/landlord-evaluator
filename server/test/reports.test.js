// Profit and loss per property, entity and person, and MTD figures.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { mtdPack, mtdQuarters, taxYearOf } from '../src/domain/reports.js';

let db;
let app;
let joint;
let company;
let a;
let b;
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, text: res.body, body: res.headers['content-type']?.includes('json') ? JSON.parse(res.body) : null };
};

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null });
  a = (await call('POST', '/api/people', { name: 'Person A' })).body;
  b = (await call('POST', '/api/people', { name: 'Person B' })).body;
  joint = (await call('POST', '/api/entities', { name: 'Joint A', kind: 'joint', married_couple: true })).body;
  company = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
  // 95/5 beneficial split, with a Form 17 so tax follows it.
  await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: a.id, share: 0.95, kind: 'beneficial', effective_from: '2020-01-01', form17_signed_on: '2020-01-01' });
  await call('POST', '/api/entity-shares', { entity_id: joint.id, person_id: b.id, share: 0.05, kind: 'beneficial', effective_from: '2020-01-01', form17_signed_on: '2020-01-01' });
  await call('POST', '/api/entity-shares', { entity_id: company.id, person_id: a.id, share: 0.5, kind: 'shareholding', effective_from: '2020-01-01' });
  await call('POST', '/api/entity-shares', { entity_id: company.id, person_id: b.id, share: 0.5, kind: 'shareholding', effective_from: '2020-01-01' });
  const oak = (await call('POST', '/api/properties', { entity_id: joint.id, name: '12 Oak Street', acquired_on: '2020-01-01' })).body;
  const elm = (await call('POST', '/api/properties', { entity_id: company.id, name: '7 Elm Road', acquired_on: '2020-01-01' })).body;
  const L = (body) => call('POST', '/api/ledger', body);
  await L({ property_id: oak.id, date: '2026-05-01', amount: 12000, category: 'Rent' });
  await L({ property_id: oak.id, date: '2026-05-02', amount: -1440, category: 'Letting agent fees' });
  await L({ property_id: oak.id, date: '2026-08-02', amount: -3000, category: 'Mortgage interest' });
  await L({ property_id: oak.id, date: '2026-09-02', amount: -20000, category: 'Refurbishment', capital_or_revenue: 'capital' });
  await L({ property_id: oak.id, date: '2026-03-02', amount: 999, category: 'Rent' }); // previous tax year
  await L({ property_id: elm.id, date: '2026-11-01', amount: 9600, category: 'Rent' });
  await L({ property_id: elm.id, date: '2026-11-01', amount: -2400, category: 'Mortgage interest' });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('dates', () => {
  it('works out tax years and MTD quarters', () => {
    expect(taxYearOf('2026-04-05').label).toBe('2025/26');
    expect(taxYearOf('2026-04-06').label).toBe('2026/27');
    expect(mtdQuarters(2026).map((q) => q.to)).toEqual(['2026-07-05', '2026-10-05', '2027-01-05', '2027-04-05']);
  });
});

describe('profit and loss', () => {
  it('per property and entity, keeping capital and the previous year out', async () => {
    const r = (await call('GET', '/api/reports/pnl?tax_year=2026')).body;
    const j = r.entities.find((e) => e.entity_id === joint.id);
    expect(j.totals).toMatchObject({ income: 12000, expenses: 1440, financeCosts: 3000, profitBeforeFinance: 10560, profit: 7560, capital: 20000 });
    const c = r.entities.find((e) => e.entity_id === company.id);
    expect(c.totals.profit).toBe(7200);
    expect(r.household.profit).toBe(14760);
    for (const rows of Object.values(r.breakdown)) {
      expect(rows.reduce((sum,row)=>sum+row.profit,0)).toBe(r.household.profit);
    }
    expect(r.breakdown.quarter).toHaveLength(4);
    const propertyId = j.properties.find(p=>p.name==='12 Oak Street').property_id;
    const detail = (await call('GET', `/api/reports/books?detail=property&property_id=${propertyId}&from=2026-05-01&to=2026-05-31`)).body;
    expect(detail.lines.map(l=>Number(l.amount))).toEqual([-1440,12000]);
  });

  it('splits personal profits by the tax split, and shows company profit separately', async () => {
    const r = (await call('GET', '/api/reports/pnl?tax_year=2026')).body;
    const pa = r.persons.find((p) => p.person_id === a.id);
    const pb = r.persons.find((p) => p.person_id === b.id);
    expect(pa).toMatchObject({ income: 11400, expenses: 1368, financeCosts: 2850, profitBeforeFinance: 10032, financeCostCredit: 570, companyProfitShare: 3600 });
    expect(pb).toMatchObject({ income: 600, expenses: 72, financeCosts: 150, companyProfitShare: 3600 });
  });

  it('exports CSV with negative numbers intact', async () => {
    const r = await call('GET', '/api/reports/pnl.csv?tax_year=2026');
    expect(r.status).toBe(200);
    expect(r.text.split('\n')[0]).toContain('Entity,Property,Income');
    expect(r.text).toContain('Joint A,12 Oak Street,12000,1440,3000,7560,20000');
    expect(r.text).toContain('-1440');
  });

  it('builds the MTD pack and checks the threshold two years on', async () => {
    const m = await mtdPack(db, { startYear: 2026, asOfToday: '2027-04-10' });
    expect(m.quarters[0].persons.find((p) => p.person_id === a.id).income).toBe(11400);
    expect(m.quarters[3].persons.find((p) => p.person_id === a.id).financeCosts).toBe(2850);
    const q = m.qualifying.find((p) => p.person_id === a.id);
    expect(q).toMatchObject({ appliesFromTaxYear: '2028/29', threshold: 20000, overThreshold: false });
    // A quarter that hasn't started is empty, not zero.
    const early = await mtdPack(db, { startYear: 2026, asOfToday: '2026-08-01' });
    expect(early.quarters.map((x) => x.started)).toEqual([true, true, false, false]);
  });

  it('uses the first recorded shares for quarters before them, and says so', async () => {
    await db.query("UPDATE entity_shares SET effective_from = '2026-12-01' WHERE entity_id = (SELECT id FROM entities WHERE name = 'Joint A')");
    const m = await mtdPack(db, { startYear: 2026, asOfToday: '2027-04-10' });
    expect(m.quarters[0].persons.find((p) => p.person_id === a.id).income).toBe(11400);
    expect(m.sharesFrom).toEqual([]); // recorded by the last quarter
    const q1 = await mtdPack(db, { startYear: 2026, asOfToday: '2026-07-01' });
    expect(q1.sharesFrom).toEqual([{ name: 'Joint A', from: '2026-12-01' }]);
  });
});
