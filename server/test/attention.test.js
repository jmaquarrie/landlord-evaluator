// One set of rules decides what needs attention, so Today, the bell and the weekly review agree.
import { describe, expect, it } from 'vitest';
import { FULL_ACCESS } from '../src/domain/access.js';
import { dueItems } from '../src/domain/attention.js';
import { listNotifications } from '../src/domain/notifications.js';
import { createRecord } from '../src/domain/records.js';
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

  it('gives the bell and Today the same answer', async () => {
    const { db } = await portfolio();
    const today = await todaySummary(db, FULL_ACCESS, {}, NOW);
    const bell = await listNotifications(db, { access: FULL_ACCESS, now: NOW, limit: 200 });
    const dated = ['task_due', 'follow_up', 'compliance', 'renewal_due', 'maintenance', 'payment_missing', 'rental_rule', 'agent_watch'];
    expect(bell.items.filter((i) => dated.includes(i.type)).map((i) => i.id).sort())
      .toEqual(today.items.filter((i) => i.alert).map((i) => i.key).sort());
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
});
