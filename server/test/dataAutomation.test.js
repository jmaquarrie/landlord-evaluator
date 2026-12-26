import '../src/app.js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { profiles } from '../src/domain/dataProfiles.js';
import { ENROL_RECORD_TYPES } from '../../src/lib/recipeEnrolment.js';
let db;
beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
});
afterAll(async () => db.close());
it('computes each supported profile against migrated tables', async () => {
  for (const { key } of ENROL_RECORD_TYPES) await profiles(db, key, [], '2026-01-02');
});
import { saveRule, refreshLists, runPlaybook } from '../src/domain/dataRules.js';
import { createRecipe, tickScheduler } from '../src/domain/recipes/engine.js';
import { FULL_ACCESS } from '../src/domain/access.js';
import { createRecord, updateRecord } from '../src/domain/records.js';
import { calculate, scoreRecord, withinHours } from '../../src/lib/dataAutomation.js';

it('keeps missing and zero denominators unknown and scores only measured inputs', () => {
  expect(calculate({ left: 'a', right: 'b', operator: '%' }, { a: 2, b: 5 })).toBe(40);
  expect(calculate({ left: 'a', right: 'b', operator: '/' }, { a: 1, b: 0 })).toBeNull();
  expect(
    scoreRecord(
      {
        conditions: [
          { field: 'a', op: 'gt', value: 2, weight: 1 },
          { field: 'b', op: 'eq', value: 0, weight: 2 },
        ],
      },
      { a: 3 },
    ).value,
  ).toBe(100);
  expect(withinHours(new Date('2026-07-06T08:00Z'), { start: 9, end: 17 })).toBe(true);
  expect(withinHours(new Date('2026-07-05T08:00Z'), { start: 9, end: 17 })).toBe(false);
});
it('starts only on a real transition and cancels on a goal before executing', async () => {
  const contact = await createRecord(db, 'contacts', { name: 'Sample' });
  const recipe = await createRecipe(db, {
    name: 'Log changes',
    enabled: true,
    steps: [{ id: 's', type: 'log', config: { text: 'test' } }],
  });
  const save = (rule) => db.transaction((tx) => saveRule(tx, { record_type: 'contact', ...rule }, 'owner'));
  const list = await save({
    kind: 'list',
    name: 'Named',
    spec: { conditions: [{ field: 'name', op: 'eq', value: 'New' }], enter: recipe.id },
  });
  await save({ kind: 'guard', name: 'Stop', spec: { goal: list.id, recipe: recipe.id } });
  const at = (n) => new Date(Date.now() + n * 70000);
  expect(await refreshLists(db, at(1))).toBe(0);
  await updateRecord(db, 'contacts', contact.id, { name: 'New' });
  expect(await refreshLists(db, at(2))).toBe(1);
  const run = (await db.query('SELECT * FROM recipe_runs WHERE recipe_id=$1', [recipe.id])).rows[0];
  expect(await refreshLists(db, at(3))).toBe(0);
  await tickScheduler(db, { onlyRunId: run.id, now: at(4), checkCronTriggers: false });
  expect((await db.query('SELECT status FROM recipe_runs WHERE id=$1', [run.id])).rows[0].status).toBe('cancelled');
});
it('creates one linked project from a pinned template and refuses duplicate starts', async () => {
  const entity = await createRecord(db, 'entities', { name: 'Sample', kind: 'ltd_company' });
  const property = await createRecord(db, 'properties', { entity_id: entity.id, name: 'Sample home' });
  const rule = await saveRule(
    db,
    { kind: 'playbook', name: 'Renewal', record_type: 'property', spec: { template: 'play-remortgage' } },
    'owner',
  );
  const start = () => db.transaction((tx) => runPlaybook(tx, rule.id, property.id, FULL_ACCESS));
  const result = await start();
  expect((await db.query('SELECT * FROM tasks WHERE project_id=$1', [result.project])).rows.length).toBe(3);
  await expect(start()).rejects.toThrow('Already attached');
});

import { quality, applyQuality, undoChange } from '../src/domain/dataQuality.js';
it('checks proposed edits on the server and refuses to undo across newer edits', async () => {
  const c = await createRecord(db, 'contacts', { name: 'Sample phone', phone: '07123 456789' });
  const fixes = (await quality(db)).filter((x) => x.id === c.id);
  await expect(applyQuality(db, [{ ...fixes[0], patch: { phone: 'other' } }], FULL_ACCESS)).rejects.toThrow('Refresh');
  await applyQuality(db, fixes, FULL_ACCESS);
  const latest = async () =>
    (await db.query('SELECT id FROM data_changes WHERE record_id=$1 AND undone_at IS NULL', [c.id])).rows[0].id;
  await undoChange(db, await latest(), FULL_ACCESS);
  await applyQuality(db, fixes, FULL_ACCESS);
  await updateRecord(db, 'contacts', c.id, { phone: 'changed' });
  await expect(undoChange(db, await latest(), FULL_ACCESS)).rejects.toThrow('record changed');
});

import { configureChecks, automaticChecks } from '../src/domain/dataQuality.js';
it('only applies opted-in corrections, honours undo', async () => {
  const company = await createRecord(db, 'companies', { name: 'Example Company' });
  const c = await createRecord(db, 'contacts', { name: 'Example', company: company.name });
  const linked = async () => (await db.query('SELECT company_id FROM contacts WHERE id=$1', [c.id])).rows[0].company_id;
  await automaticChecks(db, new Date());
  expect(await linked()).toBeNull();
  await configureChecks(db, { company: true }, 'owner');
  await automaticChecks(db, new Date());
  expect(await linked()).toBe(company.id);
  const log = (await db.query('SELECT id FROM data_changes WHERE record_id=$1', [c.id])).rows[0];
  await undoChange(db, log.id, FULL_ACCESS);
  await automaticChecks(db, new Date(Date.now() + 3600000));
  expect(await linked()).toBeNull();
});
it('derives deal and finance fields from real inputs and preserves missing balances', async () => {
  const p = (await db.query('SELECT * FROM properties LIMIT 1')).rows[0];
  const deal = await createRecord(db, 'deals', {
    entity_id: p.entity_id,
    stage: 'Lead',
    data: { askingPrice: 100000, rent: 750, arv: 135000 },
  });
  const d = (await profiles(db, 'deal', [], '2026-01-02')).get(deal.id);
  expect(d.metrics.grossYield).toBe(9);
  expect(d.metrics.dealScore).toBeTypeOf('number');
  await createRecord(db, 'valuations', { property_id: p.id, valued_on: '2025-01-01', amount: 100000 });
  const metrics = async () => (await profiles(db, 'property', [], '2026-01-02')).get(p.id).metrics;
  expect((await metrics()).equity).toBeNull();
  await createRecord(db, 'loans', {
    entity_id: p.entity_id,
    property_id: p.id,
    lender: 'Example lender',
    rate: 3.9,
    balance: 60000,
    fixed_until: '2026-01-12',
  });
  expect(await metrics()).toMatchObject({ equity: 40000, ltv: 60, rate: 3.9, renewalDays: 10 });
});

import { mergeDuplicates } from '../src/domain/dataQuality.js';
it('merges identical contacts while preserving call restrictions and moves tasks', async () => {
  const add = (extra) => createRecord(db, 'contacts', { name: 'Sample Person', email: 'example@example.test', ...extra });
  const a = await add({}),
    b = await add({ do_not_call: true });
  const task = (await db.query('SELECT id FROM tasks LIMIT 1')).rows[0];
  await updateRecord(db, 'tasks', task.id, { owner_contact_id: b.id });
  await db.transaction((tx) => mergeDuplicates(tx, { id: a.id, other: b.id }, FULL_ACCESS));
  expect((await db.query('SELECT do_not_call FROM contacts WHERE id=$1', [a.id])).rows[0].do_not_call).toBe(true);
  expect((await db.query('SELECT owner_contact_id FROM tasks WHERE id=$1', [task.id])).rows[0].owner_contact_id).toBe(a.id);
});

it('starts a playbook on a future match and keeps the new project on re-entry', async () => {
  const p = (await db.query('SELECT * FROM properties LIMIT 1')).rows[0];
  const play = (await db.query("SELECT id FROM data_rules WHERE kind='playbook' AND spec->>'template'='play-works'"))
    .rows[0];
  const rule = await saveRule(
    db,
    {
      kind: 'list',
      record_type: 'property',
      name: 'Works start',
      spec: { playbook: play.id, conditions: [{ field: 'name', op: 'eq', value: 'New works' }] },
    },
    'owner',
  );
  const projects = async () => (await db.query("SELECT * FROM projects WHERE data->>'playbook'=$1", [play.id])).rows;
  expect((await projects()).length).toBe(0);
  for (const [n, name] of ['New works', 'Previous', 'New works'].entries()) {
    await updateRecord(db, 'properties', p.id, { name });
    await refreshLists(db, new Date(Date.now() + (10 + n) * 70000));
    expect((await db.query('SELECT last_error FROM data_rules WHERE id=$1', [rule.id])).rows[0].last_error).toBeNull();
    expect(await projects()).toHaveLength(1);
  }
});

it('rejects unknown fields and unapproved outreach before a list can be saved', async () => {
  const rule = (spec) => saveRule(db, { name: 'Example', kind: 'list', record_type: 'contact', spec }, 'owner');
  await expect(rule({ conditions: [{ field: 'unknown', op: 'eq', value: 'test' }] })).rejects.toThrow('condition');
  const recipe = await createRecipe(db, {
    name: 'Phone',
    enabled: true,
    steps: [{ id: 'ring', type: 'call.place', config: { to: '{{contact.phone}}', brief: 'Review', gatherInfoOnly: true } }],
  });
  await expect(rule({ conditions: [{ field: 'name', op: 'eq', value: 'Test' }], enter: recipe.id })).rejects.toThrow(
    'approval',
  );
});
