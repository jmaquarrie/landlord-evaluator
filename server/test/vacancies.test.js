// When this month's rent counts towards occupancy (F-349).
import { afterAll, beforeAll, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import '../src/app.js'; // loads the money modules in the order the app does
import { vacancyReport } from '../src/domain/reports.js';

let db;
beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  await db.query("INSERT INTO entities (id, name, kind) VALUES ('e1', 'Sample Ltd', 'ltd_company')");
  await db.query("INSERT INTO properties (id, entity_id, name, status, acquired_on) VALUES ('p1', 'e1', '12 Sample Street', 'let', '2026-10-01')");
});
afterAll(() => db.close());
const report = async () => (await vacancyReport(db, { from: '2026-04-06', to: '2027-04-05', asOfToday: '2026-12-22' })).properties[0];

it('leaves an unfinished month out until its rent arrives, then counts it as let', async () => {
  expect(await report()).toMatchObject({ activeMonths: 2, occupiedMonths: 0, voidMonthLabels: ['2026-10', '2026-11'] });
  await db.query(`INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue, source)
    VALUES ('l1', 'e1', 'p1', '2026-12-10', 900, 'Rent', 'revenue', 'freeagent')`);
  expect(await report()).toMatchObject({ activeMonths: 3, occupiedMonths: 1, voidMonths: 2, occupancyRate: 33.3, rentCollected: 900 });
});
