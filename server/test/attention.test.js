// One set of rules decides what needs attention, so Today, the bell and the weekly review agree.
import { describe, expect, it } from 'vitest';
import { FULL_ACCESS } from '../src/domain/access.js';
import { dueItems } from '../src/domain/attention.js';
import { listNotifications } from '../src/domain/notifications.js';
import { createRecord } from '../src/domain/records.js';
import { EXTRA_BOXES, PROFIT_THIS_MONTH } from '../../src/lib/todayBoxes.js';
import { todayBoxes } from '../src/domain/todayBoxes.js';
import { todaySummary } from '../src/domain/todayWork.js';
import { connectMemory, migrate } from '../src/db.js';

const NOW = new Date('2026-06-15T09:00:00Z');
const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString().slice(0, 10);

async function portfolio() {
  const db = await connectMemory();
  await migrate(db);
  const add = (resource, row) => createRecord(db, resource, row);
  const co = await add('entities', { name: 'Sample Homes Ltd', kind: 'ltd_company', accounts_due: inDays(50) });
  const other = await add('entities', { name: 'Sample Personal', kind: 'sole' });
  const house = await add('properties', { name: '12 Sample Street', entity_id: co.id, status: 'let' });
  const sold = await add('properties', { name: '9 Sold Street', entity_id: co.id, status: 'sold' });
  const cert = (property_id, rule_key, next_due, status = 'valid') => db.query(
    `INSERT INTO compliance_items (id, property_id, rule_key, next_due, status) VALUES ($1, $2, $3, $4, $5)`,
    [`${property_id}-${rule_key}`, property_id, rule_key, next_due, status]);
  await db.query("UPDATE compliance_items SET status = 'not_needed'");
  await cert(house.id, 'gas_safety', inDays(20));
  await cert(house.id, 'eicr', inDays(50));
  await cert(sold.id, 'gas_safety', inDays(-10));
  await add('loans', { property_id: house.id, entity_id: co.id, lender: 'Sample Bank', fixed_until: inDays(120), term_end: inDays(80) });
  await add('insurance', { property_id: sold.id, entity_id: co.id, insurer: 'Old Cover', renews_on: inDays(5) });
  await add('tenancies', { property_id: house.id, status: 'current', start_on: inDays(-10), fixed_term_end: inDays(45), deposit: 900 });
  const project = await add('projects', { name: 'Sample repair', entity_id: co.id, property_id: house.id });
  await add('tasks', { project_id: project.id, name: 'Due today', due_on: inDays(0) });
  await add('tasks', { project_id: project.id, name: 'Due next week', due_on: inDays(7) });
  return { db, co, other, house };
}

describe('attention rules', () => {
  it('separates what is coming up from what needs attention, and ignores sold properties', async () => {
    const { db, co, house } = await portfolio();
    const items = await dueItems(db, { access: FULL_ACCESS, now: NOW });
    const seen = Object.fromEntries(items.map((i) => [i.title, i.alert]));
    expect(seen).toMatchObject({
      'Due today': true, 'Due next week': false,
      'Loan term ends · Sample Bank': true, 'Fixed rate ends · Sample Bank': false,
      'Unprotected deposit · 12 Sample Street': true, 
      'Company accounts due · Sample Homes Ltd': true,
    });
    const certs = items.filter((i) => i.type === 'compliance');
    expect(certs.map((i) => i.alert)).toEqual([true, false]);
    expect(items.some((i) => /Sold|Old Cover/.test(i.title + i.detail))).toBe(false);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    const dates = items.map((i) => i.due_on).filter(Boolean);
    expect(dates).toEqual(dates.toSorted());
    // A property view leaves out filings, which belong to the company.
    const one = await dueItems(db, { access: FULL_ACCESS, entityId: co.id, propertyId: house.id, now: NOW });
    expect(one.some((i) => i.record_type === 'entity')).toBe(false);
    expect(one.length).toBe(items.length - 1);
  });

  it('counts the boxes added to Today for what is picked and who is asking (F-456)', async () => {
    const { db, co, other, house } = await portfolio();
    await db.query("UPDATE tenancies SET rent = 100, rent_frequency = 'weekly'");
    await db.query("INSERT INTO contacts (id, name, next_follow_up_on) VALUES ('c1', 'Sample Agent', '2026-06-10')");
    const ids = EXTRA_BOXES.map((b) => b.id);
    const all = await todayBoxes(db, { ids: [...ids, 'made:up'], access: FULL_ACCESS, now: NOW });
    expect(Object.keys(all)).toEqual(ids);
    expect(all).toMatchObject({ 'whatsapp:unread': 0, 'compliance:due': 2, 'tenancies:rent': 433.33, 'tasks:overdue': 0, 'tasks:week': 2, 'properties:owned': 1, 'properties:empty': 0, 'loans:ending': 1, 'contacts:follow': 1, 'insurance:due': 0 });
    expect(await todayBoxes(db, { ids: ['tasks:week', 'contacts:follow'], access: FULL_ACCESS, entityId: other.id, now: NOW })).toEqual({ 'tasks:week': 0, 'contacts:follow': null });
    expect((await todayBoxes(db, { ids: ['tasks:week'], access: FULL_ACCESS, entityId: co.id, propertyId: house.id, now: NOW }))['tasks:week']).toBe(2);
    const member = { isOwner: false, read: new Set([other.id]), write: new Set() };
    expect(await todayBoxes(db, { ids: ['tasks:week', 'recipes:active', 'properties:owned'], access: member, now: NOW })).toEqual({ 'tasks:week': 0, 'properties:owned': 0 });
  });

  it('gives the profit for this month, leaving out what was spent buying or improving (F-464)', async () => {
    const { db, co, other, house } = await portfolio();
    const profit = async (opts = {}) => (await todayBoxes(db, { ids: [PROFIT_THIS_MONTH], access: FULL_ACCESS, now: NOW, ...opts }))[PROFIT_THIS_MONTH];
    expect(await profit()).toBeNull(); // nothing in the books yet is not a profit of £0
    const add = (id, date, amount, capital, category) => db.query(
      "INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue, source) VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual')",
      [id, co.id, house.id, date, amount, category, capital]);
    const month = inDays(0).slice(0, 7);
    await add('l1', `${month}-01`, 900, 'revenue', 'Rent');
    await add('l2', `${month}-01`, -250, 'revenue', 'Repairs');
    await add('l3', `${month}-01`, -5000, 'capital', 'Kitchen');
    await add('l4', inDays(-60), 400, 'revenue', 'Rent');
    expect(await profit()).toBe(650);
    expect(await profit({ propertyId: house.id })).toBe(650);
    expect(await profit({ entityId: other.id })).toBeNull();
    const queries = [];
    const measured = { query(sql, values) { queries.push(sql); return db.query(sql, values); } };
    const result = await todayBoxes(measured, { ids: [PROFIT_THIS_MONTH], access: FULL_ACCESS, now: NOW });
    expect(result[PROFIT_THIS_MONTH]).toBe(650);
    expect(queries).toHaveLength(1);
    const restricted = { isOwner: false, read: new Set([other.id]) };
    expect(await profit({ access: restricted, entityId: co.id })).toBeNull();
    await db.query("UPDATE ledger_lines SET capital_or_revenue = 'capital' WHERE entity_id = $1", [co.id]);
    expect(await profit()).toBe(0);
    await db.query("INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at) VALUES ($1, 'sandbox', 'x', 'x', now())", [co.id]);
    expect(await profit()).toBeNull();
    await db.query("UPDATE ledger_lines SET source = 'freeagent', capital_or_revenue = 'revenue' WHERE id = 'l2'");
    expect(await profit({ propertyId: house.id })).toBe(-250);
  });

  it('shows today plus the next seven calendar days', async () => {
    const { db } = await portfolio();
    const at = (n) => `${inDays(n)}T12:00:00Z`;
    for (const [id, n] of [['gone', -1], ['now', 0], ['last', 7], ['later', 8]]) {
      await db.query("INSERT INTO viewings (id, title, scheduled_for, status) VALUES ($1, $1, $2, 'scheduled')", [id, at(n)]);
    }
    const { work } = await todaySummary(db, FULL_ACCESS, {}, NOW);
    expect(work.viewings.map((v) => v.id)).toEqual(['now', 'last']);
  });

  it('gives the bell and Today the same answer', async () => {
    const { db } = await portfolio();
    const today = await todaySummary(db, FULL_ACCESS, {}, NOW);
    const bell = await listNotifications(db, { access: FULL_ACCESS, now: NOW, limit: 200 });
    const dated = ['task_due', 'follow_up', 'compliance', 'renewal_due', 'maintenance', 'payment_missing', 'rental_rule', 'agent_watch', 'empty_visit'];
    expect(bell.items.filter((i) => dated.includes(i.type)).map((i) => i.id).sort())
      .toEqual(today.items.filter((i) => i.alert).map((i) => i.key).sort());
  });

  it('asks for a visit every two weeks while an owned property is empty', async () => {
    const { db, co, house, other } = await portfolio();
    const visits = async (opts = {}) => (await dueItems(db, { access: FULL_ACCESS, now: NOW, ...opts })).filter((i) => i.type === 'empty_visit')
      .map(({ property_id, due_on, alert }) => ({ property_id, due_on, alert }));
    expect(await visits()).toEqual([]); // one is let, the other sold
    await db.query("UPDATE tenancies SET status = 'ended', ended_on = $2 WHERE property_id = $1", [house.id, inDays(-14)]);
    const due = { property_id: house.id, due_on: inDays(0), alert: true };
    expect(await visits()).toEqual([due]);
    expect((await listNotifications(db, { access: FULL_ACCESS, now: NOW, limit: 200 })).items.some((i) => i.type === 'empty_visit')).toBe(true);
    expect(await visits({ access: { isOwner: false, actor: 'member', read: new Set([other.id]), write: new Set() } })).toEqual([]);
    // Recording a visit starts the two weeks again: quiet, then coming up, then late.
    await createRecord(db, 'property-visits', { property_id: house.id, visited_on: inDays(0), notes: 'All fine' });
    expect(await visits()).toEqual([]);
    const on = (n) => ({ now: new Date(`${inDays(n)}T09:00:00Z`) });
    expect(await visits(on(10))).toEqual([{ ...due, due_on: inDays(14), alert: false }]);
    expect(await visits(on(20))).toEqual([{ ...due, due_on: inDays(14) }]);
    // A tenancy that hasn't started leaves it empty; one that has stops the reminders.
    const next = await createRecord(db, 'tenancies', { property_id: house.id, status: 'upcoming', start_on: inDays(30) });
    expect(await visits(on(14))).toHaveLength(1);
    await db.query("UPDATE tenancies SET status = 'current', start_on = $2 WHERE id = $1", [next.id, inDays(5)]);
    expect(await visits(on(14))).toEqual([]);
    // Marked let with no tenancy recorded is a gap in the records, not an empty home.
    const gap = await createRecord(db, 'properties', { name: '14 Sample Street', entity_id: co.id, status: 'let', acquired_on: inDays(-400) });
    expect(await visits()).toEqual([]);
    await db.query("UPDATE properties SET status = 'void' WHERE id = $1", [gap.id]);
    expect(await visits()).toEqual([{ property_id: gap.id, due_on: inDays(0), alert: true }]);
    await db.query("UPDATE settings SET value = jsonb_set(value, '{emptyVisitDays}', '0') WHERE key = 'attention_windows'");
    expect(await visits()).toEqual([]);
  });

  it('follows the windows in settings', async () => {
    const { db } = await portfolio();
    await db.query("UPDATE settings SET value = jsonb_set(value, '{complianceAlertDays}', '55') WHERE key = 'attention_windows'");
    const items = await dueItems(db, { access: FULL_ACCESS, now: NOW });
    expect(items.filter((i) => i.type === 'compliance').map((i) => i.alert)).toEqual([true, true]);
  });

  it('shows a member only the entities they can read', async () => {
    const { db, co, other } = await portfolio();
    const member = (id) => ({ isOwner: false, actor: 'member', read: new Set([id]), write: new Set() });
    expect(await dueItems(db, { access: member(other.id), now: NOW })).toEqual([]);
    expect(await dueItems(db, { access: member(other.id), entityId: co.id, now: NOW })).toEqual([]);
    expect((await dueItems(db, { access: member(co.id), now: NOW })).length).toBeGreaterThan(5);
  });

  it('lists the last five recipes that ran, with what each did and what is next', async () => {
    const { db, house, other } = await portfolio();
    const steps = [{ id: 'a', name: 'Ask the agent', type: 'email.send' }, { id: 'b', name: 'Wait a week', type: 'wait.duration' }, { id: 'c', name: 'Chase', type: 'email.send' }];
    await db.query("INSERT INTO recipes (id, slug, name, steps) VALUES ('r', 'gas-chase', 'Gas safety chase', $1)", [JSON.stringify(steps)]);
    await db.query("INSERT INTO recipe_versions (id, recipe_id, version, snapshot) VALUES ('rv', 'r', 1, $1)", [JSON.stringify({ steps })]);
    const run = (id, status, daysAgo, { step = null, dry = false, property = house.id } = {}) => db.query(
      `INSERT INTO recipe_runs (id, recipe_id, recipe_version, status, started_at, current_step_id, dry_run, property_id) VALUES ($1, 'r', 1, $2, $3, $4, $5, $6)`,
      [id, status, new Date(NOW - daysAgo * 86400000), step, dry, property]);
    await run('practice', 'completed', 0, { dry: true });
    await run('now', 'waiting', 1, { step: 'b' });
    for (let i = 2; i < 8; i += 1) await run(`old${i}`, i === 2 ? 'failed' : 'completed', i);
    await db.query(`INSERT INTO recipe_step_runs (id, run_id, step_id, status, output, error, created_at) VALUES
      ('s1', 'now', 'a', 'succeeded', '{"to":"agent@example.test","subject":"Gas check"}', NULL, now() - interval '1 minute'), ('s2', 'now', 'b', 'waiting', NULL, NULL, now()),
      ('s3', 'old2', 'a', 'failed', NULL, 'Mailbox refused it', now())`);
    await db.query("UPDATE recipe_runs SET finished_at=$1 WHERE id IN ('old5','practice')", [NOW]);
    await db.query("UPDATE recipe_step_runs SET wake_at=$1 WHERE id='s2'", [new Date(NOW.getTime() + 3600000)]);
    const { recent, automation } = await todaySummary(db, FULL_ACCESS, { view: 'focus' }, NOW);
    expect(automation).toMatchObject({ completed: 1, next: { id: 'now', name: 'Gas safety chase' } });
    expect((await todaySummary(db, FULL_ACCESS, { view: 'focus', entity_id: other.id }, NOW)).automation).toEqual({completed: 0, next: null});
    expect(recent.map((r) => r.id)).toEqual(['now', 'old2', 'old3', 'old4', 'old5']);
    expect(recent[0]).toMatchObject({ recipe_name: 'Gas safety chase', property_name: '12 Sample Street', status: 'waiting',
      done: [{ name: 'Ask the agent', text: null }], next: [{ name: 'Wait a week' }, { name: 'Chase', text: null }] });
    expect(recent[1]).toMatchObject({ next: [], done: [{ failed: true, text: 'This didn’t work: Mailbox refused it' }] });
    expect((await todaySummary(db, FULL_ACCESS, { entity_id: other.id }, NOW)).recent).toEqual([]);
    expect((await todaySummary(db, { isOwner: false, actor: 'member', read: new Set([house.entity_id]), write: new Set() }, {}, NOW)).recent).toEqual([]);
  });
});
