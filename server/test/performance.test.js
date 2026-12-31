// Finance > Reports: the return on the whole portfolio, each property, the checks and the monthly trend.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { keepMonth, performance, trailingYear } from '../src/domain/performance.js';

const ON = '2026-12-01';
let db; let app; let co; let joint; let let_; let empty;
const made = async (url, payload) => {
  const res = await app.inject({ method: 'POST', url, payload, headers: { authorization: 'Bearer tok' } });
  if (res.statusCode >= 300) throw new Error(`${url} ${res.body}`);
  return JSON.parse(res.body);
};
const line = (p, date, category, amount, more) => made('/api/ledger', { property_id: p.id, date, category, amount, capital_or_revenue: 'revenue', ...more });

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, apiToken: 'tok', attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, agent: { notify: null } });
  co = await made('/api/entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' });
  joint = await made('/api/entities', { name: 'Joint A and B', kind: 'joint' });
  // £80,000 in a home worth £100,000, let at £800, with £50,000 owed at 5%.
  let_ = await made('/api/properties', { entity_id: co.id, name: '12 Sample Street', acquired_on: '2026-01-10', purchase_price: 70000, purchase_costs: 4000 });
  await made('/api/valuations', { property_id: let_.id, valued_on: '2026-11-01', amount: 100000 });
  await made('/api/tenancies', { property_id: let_.id, rent: 800, start_on: '2026-04-01', status: 'current' });
  await made('/api/loans', { entity_id: co.id, property_id: let_.id, lender: 'Sample Bank', balance: 50000, rate: 5 });
  await line(let_, '2026-02-10', 'Repairs', -6000); // before it was let, so part of what it cost
  await line(let_, '2026-02-12', 'Computer Software', -240); // the company's own
  // Empty since 10 November, with its fix ending in 90 days.
  empty = await made('/api/properties', { entity_id: joint.id, name: '7 Example Road', acquired_on: '2017-06-01', purchase_price: 200000 });
  await made('/api/valuations', { property_id: empty.id, valued_on: '2026-10-01', amount: 300000 });
  await made('/api/tenancies', { property_id: empty.id, rent: 1500, start_on: '2024-01-01', ended_on: '2026-11-10', status: 'ended' });
  await made('/api/loans', { entity_id: joint.id, property_id: empty.id, lender: 'Example Bank', balance: 100000, rate: 5, revert_rate: 7, fixed_until: '2027-03-01' });
});
afterAll(async () => { await app.close(); await db.close(); });

it('works each property out from its own rent, costs, loan and cash', async () => {
  const r = await performance(db, { on: ON });
  const p = r.properties.find((x) => x.property_id === let_.id);
  expect(p).toMatchObject({ equity: 50000, cost: 80000, cashIn: 30000, gain: 20000, empty: false, ltv: 50 });
  // Rent less 4% empty time is 9,216. Costs are 12% agent plus VAT, 5% upkeep and £300 of certificates. Interest is 2,500.
  expect(p.now).toMatchObject({ rent: 9216, costs: 2088, interest: 2500, income: 4628, growth: 3000, basis: 'estimate' });
  expect(p.now).toMatchObject({ grossYield: 9.2, netYield: 7.1, cashOnCash: 15.4, returnOnEquity: 9.3, totalReturn: 15.3 });
  expect(p.now.irr).toBeGreaterThan(12);
  expect(p.now.npv).toBeGreaterThan(0); // better than the 7% needed
  expect(p.verdict.label).toBe('Strong');
});

it('shows an empty home as it is, and as it would be let again', async () => {
  const r = await performance(db, { on: ON });
  expect(r.properties[0].property_id).toBe(empty.id); // weakest first
  const p = r.properties[0];
  expect(p).toMatchObject({ empty: true, emptySince: '2026-11-10', lastRent: 1500, equity: 200000 });
  // Three months at 5% and nine at 7%.
  expect(p.now).toMatchObject({ rent: 0, costs: 300, interest: 6507, income: -6807, totalReturn: 1.1 });
  expect(p.ifLet).toMatchObject({ rent: 17280, income: 7121, totalReturn: 8.1 });
  expect(r.moves.map((m) => [m.title, m.gain])).toEqual([['Let 7 Example Road again', 13928], ['Get a new rate for 7 Example Road', 2000]]);
});

it('adds them up into one verdict, with the company’s own costs taken off the whole and no one home', async () => {
  const r = await performance(db, { on: ON });
  expect(r.overheads).toBe(240);
  expect(r.totals).toMatchObject({ value: 400000, debt: 150000, equity: 250000, income: 4628 - 6807 - 240, growth: 12000, ltv: 37.5, totalReturn: 3.8 });
  expect(r.verdict.label).toBe('Well below par');
  expect(r.allLet.totalReturn).toBe(9.4);
  expect(r.checks.map((c) => [c.id.split('-')[0], c.tone])).toEqual([['rent', 'warning'], ['borrowing', 'success'], ['fix', 'danger'], ['let', 'warning']]);
  expect(r.trust).toBe('Partly');
  expect(r.missing.map((m) => m.short)).toEqual(expect.arrayContaining(['books', 'buying costs']));
});

it('is judged by your own rules', async () => {
  await db.query("UPDATE settings SET value = value || '{\"requiredReturnPercent\": 3}' WHERE key = 'performance'");
  expect((await performance(db, { on: ON })).verdict.label).toBe('On track');
  await db.query("UPDATE settings SET value = value || '{\"requiredReturnPercent\": 7}' WHERE key = 'performance'");
});

it('notices borrowing in the books that is not in Loans, and never counts it as money spent on the property', async () => {
  const p = await made('/api/properties', { entity_id: co.id, name: '9 Loan Lane', acquired_on: '2026-03-01', purchase_price: 60000, purchase_costs: 3000 });
  await line(p, '2026-03-01', 'Property Loan', 40000, { capital_or_revenue: 'capital' });
  const r = await performance(db, { on: ON, entityIds: [co.id] });
  const row = r.properties.find((x) => x.property_id === p.id);
  expect(row.missing.map((m) => m.short)).toContain('loan terms');
  expect(row).toMatchObject({ cost: 63000 });
  await line(p, '2026-03-05', 'Property Loan', 5000, { capital_or_revenue: 'capital' });
  expect((await performance(db, { on: ON, entityIds: [co.id] })).properties.find((x) => x.property_id === p.id).cost).toBe(63000);
  await db.query('DELETE FROM ledger_lines WHERE property_id = $1', [p.id]);
  await db.query("UPDATE properties SET status = 'sold' WHERE id = $1", [p.id]);
});

it('says all cash out instead of a cash on cash return when nothing of yours is left in', async () => {
  await db.query('UPDATE loans SET balance = 85000 WHERE property_id = $1', [let_.id]);
  const p = (await performance(db, { on: ON })).properties.find((x) => x.property_id === let_.id);
  expect(p).toMatchObject({ allCashOut: true, cashIn: -5000 });
  expect(p.now.cashOnCash).toBeNull();
  await db.query('UPDATE loans SET balance = 50000 WHERE property_id = $1', [let_.id]);
});

it('keeps one figure a month for each owner, the last one', async () => {
  expect(await keepMonth(db, '2026-11-15')).toBe(2);
  await keepMonth(db, '2026-11-30');
  await keepMonth(db, ON);
  const { trend } = await performance(db, { on: ON });
  expect(trend.map((t) => t.month)).toEqual(['2026-11', '2026-12']);
  expect(trend[1]).toMatchObject({ equity: 250000, totalReturn: 3.8 });
  expect((await performance(db, { on: ON, entityIds: [co.id] })).trend[1].equity).toBe(50000);
});

it('answers on its own address, for one owner or all', async () => {
  const get = (q) => app.inject({ method: 'GET', url: `/api/reports/performance${q}`, headers: { authorization: 'Bearer tok' } }).then((x) => JSON.parse(x.body));
  expect((await get('')).properties).toHaveLength(2);
  expect((await get(`?entity_id=${co.id}`)).properties.map((p) => p.name)).toEqual(['12 Sample Street']);
});

it('puts what the deal said beside what the property does', async () => {
  const forecast = async () => (await performance(db, { on: ON, entityIds: [co.id] })).properties.find((x) => x.property_id === let_.id).forecast;
  expect(await forecast()).toBeNull();
  const deal = { id: 'd1', purchasePrice: 70000, refurbCost: 6000, arv: 95000, rent: 750, monthsToRefi: 6 };
  await db.query("INSERT INTO deals (id, stage, data, property_id) VALUES ('d1', 'Refinanced', $1, $2)", [JSON.stringify(deal), let_.id]);
  const linked = await forecast();
  expect(linked).toMatchObject({ on: null, monthRent: 750, value: 95000 });
  expect(linked.netYield).toBeGreaterThan(5);
  // The appraisal kept at the purchase is what was promised, so it comes before the deal as it is now.
  await db.query("INSERT INTO projects (id, entity_id, property_id, name, data) VALUES ('p1', $1, $2, 'Buy it', $3)", [co.id, let_.id, JSON.stringify({ baseline: { on: '2025-12-01', inputs: { ...deal, rent: 780 }, assumptions: {}, missing: [] } })]);
  expect(await forecast()).toMatchObject({ on: '2025-12-01', monthRent: 780 });
  // One without the figures to judge by says nothing.
  await db.query("UPDATE projects SET data = $1 WHERE id = 'p1'", [JSON.stringify({ baseline: { on: '2025-12-01', inputs: { ...deal, arv: 0 }, missing: ['arv'] } })]);
  expect(await forecast()).toBeNull();
});

it('annualises observed months including known vacancies but skips gaps in coverage',()=>{
  const rows=[
    {date:'2025-12-28',amount:2000,category:'Rent'},
    {date:'2026-08-05',amount:900,category:'Rent'},
    {date:'2026-10-05',amount:900,category:'Rent'},
    {date:'2026-11-10',amount:-300,category:'Repairs'},
  ];
  const ended=[{start_on:'2024-01-01',ended_on:'2026-10-31'}];
  expect(trailingYear(rows,ended,'2026-12-31')).toEqual({months:4,rent:5400,costs:900,interest:0});
  expect(trailingYear([],[],'2026-12-31')).toBeNull();
});

it('uses booked income and signed cost refunds even without a rent category', () => {
  const lines = [[11000,'income'],[-2500,'cost'],[500,'cost']].map(([amount,flow]) => ({amount,flow,date:'2026-01-01',category:'Sales'}));
  const year = trailingYear(lines,[{start_on:'2025-01-01',ended_on:'2026-01-31'}],'2026-12-31');
  expect(year.rent - year.costs).toBe(9000);
});
