// Cashflow forecast and stress test.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { forecastsFor, forecast, loanPayment, monthStarts } from '../src/domain/cashflow.js';

describe('cashflow maths', () => {
  it('lists the next months', () => {
    expect(monthStarts('2026-12-14', 3)).toEqual(['2027-01-01', '2027-02-01', '2027-03-01']);
  });

  it('works out interest-only and repayment payments, and the revert rate after a fix', () => {
    const io = { balance: 120000, rate: 5, fixed_until: '2027-03-31', revert_rate: 8 };
    expect(loanPayment(io, '2027-01-01')).toBe(500);
    expect(loanPayment(io, '2027-04-01')).toBe(800);
    expect(loanPayment(io, '2027-01-01', { rateRisePoints: 2 })).toBe(500); // fixed rates don't move
    expect(loanPayment(io, '2027-01-01', { rateRisePoints: 2, stressFixed: true })).toBe(700);
    expect(loanPayment({ balance: 100000, rate: 0, repayment_type: 'repayment', term_end: '2036-12-01' }, '2026-12-01')).toBeCloseTo(833.33, 1);
  });

  it('runs base and stressed cases', () => {
    const input = {
      from: '2026-12-14', months: 12, startCash: 3000, reserveTarget: 2000,
      properties: [{ id: 'p' }], tenancies: [{ property_id: 'p', rent: 1000, rent_frequency: 'monthly', status: 'current' }],
      loans: [{ balance: 120000, rate: 5 }], insurance: [{ premium: 360, renews_on: '2026-03-15' }],
      cfg: { maintenancePercentOfRent: 5, compliancePerPropertyGbp: 240, agentFeeVat: false }, agentFeePercent: 10,
    };
    const base = forecast(input);
    expect(base.rows[0]).toMatchObject({ rent: 1000, agentFees: 100, maintenance: 50, compliance: 20, mortgage: 500, net: 330 });
    expect(base.rows[2].insurance).toBe(360);
    expect(base.totals.net).toBe(330 * 12 - 360);
    const stressed = forecast({ ...input, stress: { rateRisePoints: 3, voidMonthsPerProperty: 12, bigRepairGbp: 5000 } });
    expect(stressed.rows[0].rent).toBe(0);
    expect(stressed.rows[0].mortgage).toBe(800);
    expect(stressed.firstNegative).toBe('2027-03-01');
  });
});

let db;
let app;
const call = async (url) => {
  const res = await app.inject({ method: 'GET', url });
  return { status: res.statusCode, body: JSON.parse(res.body) };
};
const post = async (url, payload) => JSON.parse((await app.inject({ method: 'POST', url, payload })).body);

describe('cashflow API', () => {
  beforeAll(async () => {
    db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null });
  });
  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('forecasts an entity from its tenancies and loans, and says what is missing', async () => {
    const e = await post('/api/entities', { name: 'Company B Ltd', kind: 'ltd_company', cash_balance: 4000 });
    const p = await post('/api/properties', { entity_id: e.id, name: '12 Sample Street', acquired_on: '2020-01-01' });
    await post('/api/properties', { entity_id: e.id, name: '7 Example Road', acquired_on: '2020-01-01' });
    await post('/api/tenancies', { property_id: p.id, rent: 950, start_on: '2025-01-01' });
    await post('/api/loans', { entity_id: e.id, property_id: p.id, lender: 'Sample Bank', balance: 100000, rate: 5.5 });
    const other = await post("/api/entities", { name: "Separate Ltd", kind: "ltd_company", cash_balance: 800 });
    let reads = 0;
    const run = ids => forecastsFor({query(...args){ reads++; return db.query(...args); }}, ids, {from:"2027-01-01"});
    const first = await run([e.id]);
    const one = reads;
    reads = 0;
    const both = await run([other.id,e.id]);
    expect(reads).toBe(one);
    expect(both).toEqual([...(await run([other.id])), ...first]);
    const r = await call(`/api/reports/cashflow?entity_id=${e.id}&rateRisePoints=2&bigRepairGbp=3000`);
    expect(r.status).toBe(200);
    const f = r.body[0];
    expect(f.startCash).toBe(4000);
    expect(f.base.rows).toHaveLength(12);
    expect(f.base.rows[0].mortgage).toBeCloseTo(458.33, 2);
    expect(f.stressed.rows[0].mortgage).toBeCloseTo(625, 2);
    expect(f.stressed.rows[2].repair).toBe(3000);
    expect(f.missing.join(' ')).toMatch(/7 Example Road: no tenancy/);
    expect((await call('/api/reports/cashflow?rentDropPercent=-5')).status).toBe(400);
  });
});
