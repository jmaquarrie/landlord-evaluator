import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { runAutopilotJob } from '../src/domain/autopilot.js';
import { dismissNotifications } from '../src/domain/notifications.js';
import { listRecords } from '../src/domain/records.js';
import { balanceSheet } from '../src/domain/reports.js';

let db;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  await db.query("INSERT INTO entities (id, name, kind, cash_balance, cash_balance_on) VALUES ('ent-1', 'Perf Ltd', 'ltd_company', 10000, '2026-12-26')");
  await db.query("INSERT INTO properties (id, entity_id, name, address, postcode, status, purchase_price, purchase_costs, acquired_on) VALUES ('prop-1', 'ent-1', '10 Oak Rd', '10 Oak Rd', 'LS1 1AA', 'let', 100000, 5000, '2024-01-01')");
  await db.query("INSERT INTO contacts (id, name, email, kind, notes, custom) VALUES ('c-1', 'Joe Bloggs', 'joe@example.test', 'Lead', 'Long private note', '{\"extra\":\"val\"}')");
});

afterAll(async () => {
  await db?.close();
});

describe('Performance optimisations', () => {
  it('projects only summary columns when fields=summary is passed to listRecords', async () => {
    const rows = await listRecords(db, 'contacts', { fields: 'summary', sort: 'name' });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('c-1');
    expect(rows[0].name).toBe('Joe Bloggs');
    expect(rows[0].notes).toBeUndefined();
    expect(rows[0].custom).toBeUndefined();

    const full = await listRecords(db, 'contacts', { sort: 'name' });
    expect(full[0].notes).toBe('Long private note');
  });

  it('batches notification dismissals in one statement without duplicating rows', async () => {
    const res = await dismissNotifications(db, ['n1', 'n2', 'n2', 'n3'], { access: { actor: 'owner', isOwner: true } });
    expect(res.dismissed).toEqual(['n1', 'n2', 'n3']);
    const count = (await db.query('SELECT COUNT(*)::int AS n FROM notification_dismissals')).rows[0].n;
    expect(count).toBe(3);
  });

  it('prunes old non-once recipe_event_dedupe keys while keeping :once: and recent keys', async () => {
    const oldDate = '2026-01-01T00:00:00Z';
    const recentDate = '2026-12-20T00:00:00Z';
    await db.query(
      `INSERT INTO recipe_event_dedupe (event_key, recipe_id, created_at) VALUES
       ('rec:old-event:1', 'rec-1', $1),
       ('rec:once:contact:c-1', 'rec-1', $1),
       ('rec:recent-event:2', 'rec-1', $2)`,
      [oldDate, recentDate],
    );
    const out = await runAutopilotJob(db, 'daily_events', { now: new Date('2026-12-26T09:00:00Z') });
    expect(out.prunedDedupe).toBe(1);
    const remaining = (await db.query('SELECT event_key FROM recipe_event_dedupe ORDER BY event_key')).rows.map((r) => r.event_key);
    expect(remaining).toEqual(['rec:once:contact:c-1', 'rec:recent-event:2']);
  });

  it('computes balanceSheet capital spend and cash deltas via SQL aggregation', async () => {
    await db.query(
      `INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue, source) VALUES
       ('l-cap', 'ent-1', 'prop-1', '2026-06-01', -15000, 'Refurbishment', 'capital', 'manual'),
       ('l-rev', 'ent-1', 'prop-1', '2026-11-01', 2000, 'Rent', 'revenue', 'manual')`,
    );
    const bs = await balanceSheet(db, { from: '2026-04-06', to: '2027-04-05', asOfToday: '2026-12-26' });
    const period = bs.periods[0];
    // Cost = 100000 + 5000 + 15000 = 120000
    expect(period.assets.propertyCost).toBe(120000);
    expect(period.assets.cash).toBe(10000);
  });
});
