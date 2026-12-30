// Many records into one recipe, recipes that start or wait on your own records, and steps that update them.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { runAutopilotJob } from '../src/domain/autopilot.js';
import { createRecipe, emitRecipeEvent, getRun, handleInboundEvent, startRun, tickScheduler } from '../src/domain/recipes/engine.js';
import { validateRecipe } from '../src/domain/recipes/validation.js';
import { CHANGEABLE } from '../../src/lib/recipeStarts.js';
import { resource } from '../src/domain/records.js';
import { activityTypes } from '../../src/lib/activityTypes.js';

let db, app, dir, owner, helper;
const NOW = new Date('2026-12-20T10:00:00Z');
const later = (ms) => new Date(NOW.getTime() + ms);
const call = async (method, url, payload, token = owner) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const log = { id: 'note', type: 'log', name: 'Note', config: { text: 'Hello' } };
const runsOf = async (id) => (await db.query('SELECT * FROM recipe_runs WHERE recipe_id = $1 ORDER BY started_at', [id])).rows;
/** Lets a run go as far as it can by `at`, past each step's countdown. */
async function go(at = NOW) {
  for (let i = 0; i < 6; i += 1) await tickScheduler(db, { now: new Date(at.getTime() + i * 61000) });
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'nectar-enrol-'));
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: dir, apiToken: 'tok-enrol', runAutopilot: false });
  await db.query("INSERT INTO entities (id, name, kind) VALUES ('ent', 'Sample Ltd', 'ltd_company')");
  for (const n of [1, 2, 3]) {
    await db.query("INSERT INTO properties (id, entity_id, name, address, postcode, status) VALUES ($1, 'ent', $2, $2, 'LS1 1AA', 'let')", [`home-${n}`, `${n} Sample Street`]);
  }
  for (const n of [1, 2, 3]) await db.query("INSERT INTO property_ownership (id, property_id, entity_id, owned_from) VALUES ($1, $2, 'ent', '2020-01-01')", [`own-${n}`, `home-${n}`]);
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Sample Owner', password: 'long-enough-password' }, 'tok-enrol')).body.token;
  await call('POST', '/api/users', { email: 'helper@example.test', name: 'Helper', password: 'another-long-password', access: [{ entity_id: 'ent', level: 'write' }] });
  helper = (await call('POST', '/api/auth/login', { email: 'helper@example.test', password: 'another-long-password' }, 'tok-enrol')).body.token;
  await db.query(`INSERT INTO contacts (id, name, email, phone, kind) VALUES
    ('con-1', 'Sam Sample', 'sam@example.com', '07700900001', 'Other'), ('con-2', 'Alex Sample', 'alex@example.com', NULL, 'Other'), ('con-3', 'No Address', NULL, NULL, 'Other')`);
});
afterAll(async () => { await app?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

describe('Enrolling many records', () => {
  let recipe;
  beforeAll(async () => {
    recipe = await createRecipe(db, {
      name: 'Say hello', attached_record_type: 'contact', inputs: [{ key: 'topic', label: 'Topic', type: 'text', required: true }],
      steps: [{ id: 'ask', type: 'approval.ask', config: { title: 'Send?' } }, { id: 'mail', type: 'email.send', config: { to: '{{contact.email}}', subject: '{{inputs.topic}}', body: 'Hello' } }],
    });
  });

  it('restricts both direct and bulk starts to the saved selection', async () => {
    const selected = await createRecipe(db, { name: 'Only selected', attached_record_type: 'contact',
      attached_record_id: 'con-1', attached_record_ids: ['con-1', 'con-2'], restrict_enrolment: true, steps: recipe.steps });
    const rejected = await call('POST', `/api/recipes/${selected.id}/enrol`, { record_type: 'contact', record_ids: ['con-1','con-3'] });
    expect(rejected.status).toBe(409);
    await expect(startRun(db, selected.id, { recordType: 'contact', recordId: 'con-3' })).rejects.toThrow(/selected/);
    expect(await runsOf(selected.id)).toHaveLength(0);
    const result = await call('POST', `/api/recipes/${selected.id}/enrol`, { record_type: 'contact', record_ids: ['con-1','con-2'], inputs: { topic: 'Repairs' } });
    expect(result.body.started).toBe(2);
  });

  it('says which are ready and what the others need, and starts nothing', async () => {
    const before = await call('POST', `/api/recipes/${recipe.id}/enrol`, { record_type: 'contact', record_ids: ['con-1', 'con-3', 'gone'], check: true });
    expect(before.status).toBe(200);
    expect(before.body.records.map((r) => r.status)).toEqual(['missing', 'missing', 'gone']);
    expect(before.body.ask.map((q) => q.key)).toEqual(['topic']);
    const after = await call('POST', `/api/recipes/${recipe.id}/enrol`, { record_type: 'contact', record_ids: ['con-1', 'con-3'], inputs: { topic: 'Hi' }, check: true });
    expect(after.body.records.map((r) => r.status)).toEqual(['ready', 'missing']);
    expect(after.body.records[1].reason).toMatch(/email address/);
    expect(await runsOf(recipe.id)).toHaveLength(0);
  });

  it('starts one run for each ready record, and never the same record twice', async () => {
    const body = { record_type: 'contact', record_ids: ['con-1', 'con-2', 'con-2', 'con-3'], inputs: { topic: 'Hi' } };
    const [a, b] = await Promise.all([call('POST', `/api/recipes/${recipe.id}/enrol`, body), call('POST', `/api/recipes/${recipe.id}/enrol`, body)]);
    expect(a.status).toBe(201);
    expect(a.body.started + b.body.started).toBe(2);
    const runs = await runsOf(recipe.id);
    expect(runs.map((r) => r.record_id).sort()).toEqual(['con-1', 'con-2']);
    expect(runs.find((r) => r.record_id === 'con-1').context.contact.email).toBe('sam@example.com');
    const again = await call('POST', `/api/recipes/${recipe.id}/enrol`, body);
    expect(again.body.started).toBe(0);
    expect(again.body.records[0].status).toBe('running');
  });

  it('fills a property question from each property', async () => {
    const r = await createRecipe(db, { name: 'Inspect', inputs: [{ key: 'home', label: 'Property', type: 'property', required: true }], steps: [log] });
    const res = await call('POST', `/api/recipes/${r.id}/enrol`, { record_type: 'property', record_ids: ['home-1', 'home-2'] });
    expect(res.body.started).toBe(2);
    expect((await runsOf(r.id)).map((x) => x.inputs.home).sort()).toEqual(['home-1', 'home-2']);
    expect((await runsOf(r.id)).map((x) => x.property_id).sort()).toEqual(['home-1', 'home-2']);
  });

  it('refuses too many, none, a switched-off recipe, a sample, and calls that would not ask first', async () => {
    const post = (id, ids) => call('POST', `/api/recipes/${id}/enrol`, { record_type: 'contact', record_ids: ids });
    expect((await post(recipe.id, [])).status).toBe(400);
    expect((await post(recipe.id, Array.from({ length: 101 }, (_, i) => `x${i}`))).status).toBe(400);
    const off = await createRecipe(db, { name: 'Off', enabled: false, steps: [log] });
    expect((await post(off.id, ['con-1'])).status).toBe(400);
    const sample = await createRecipe(db, { name: 'Sample', is_example: true, steps: [log] });
    expect((await post(sample.id, ['con-1'])).status).toBe(400);
    const caller = await createRecipe(db, { name: 'Ring', steps: [{ id: 'ring', type: 'call.place', config: { to: '{{contact.phone}}', brief: 'Hi', gatherInfoOnly: true } }] });
    const res = await post(caller.id, ['con-1']);
    expect(res.status).toBe(400);
    expect(res.body.error || res.body.message).toMatch(/without asking you first/);
    expect(await runsOf(caller.id)).toHaveLength(0);
  });

  it('is for a signed-in owner only', async () => {
    const as = async (token) => (await call('POST', `/api/recipes/${recipe.id}/enrol`, { record_type: 'contact', record_ids: ['con-1'] }, token)).status;
    expect(helper).toBeTruthy();
    expect(await as('wrong')).toBe(401);
    expect(await as(helper)).toBe(403);
    expect(await as('tok-enrol')).toBe(403); // an automation
  });
});

describe('Recipes that start by themselves', () => {
  const on = (event, filter) => createRecipe(db, { name: `On ${event}`, trigger: { kind: 'event', event, ...(filter ? { filter } : {}) }, steps: [log] });

  it('must ask before a call or text', () => {
    const recipe = { name: 'Ring', trigger: { kind: 'event', event: 'rent.overdue' }, steps: [{ id: 'ring', type: 'call.place', config: { to: '1', gatherInfoOnly: true } }] };
    expect(validateRecipe(recipe).errors.map((e) => e.code)).toContain('event_contact');
    recipe.steps.unshift({ id: 'ask', type: 'approval.ask', next: { onSuccess: 'ring', onFailure: null, onExpired: null } });
    expect(validateRecipe(recipe).errors).toEqual([]);
  });

  it('starts for late rent, someone leaving and a home that is newly empty, once each', async () => {
    await db.query(`INSERT INTO tenancies (id, property_id, tenants, status, start_on, ended_on, rent, rent_due_day) VALUES
      ('ten-1', 'home-1', '{Pat Sample}', 'current', '2025-01-01', NULL, 900, 1), ('ten-2', 'home-2', '{Jo Sample}', 'current', '2025-01-01', '2027-01-31', 800, 1),
      ('ten-3', 'home-3', '{Lee Sample}', 'ended', '2025-01-01', '2026-12-15', 700, 1)`);
    await db.query("INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue) VALUES ('rent-2', 'ent', 'home-2', '2026-12-02', 800, 'Rental income', 'revenue')");
    // Late rent looks at last month too, so November is paid.
    await db.query("INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue, source, external_ref) VALUES ('nov-1', 'ent', 'home-1', '2026-11-02', 900, 'Rent', 'revenue', 'freeagent', 'nov-1'), ('nov-2', 'ent', 'home-2', '2026-11-02', 800, 'Rental income', 'revenue', 'freeagent', 'nov-2')");
    const [late, leaving, empty] = [await on('rent.overdue'), await on('tenancy.ending'), await on('property.empty')];
    await runAutopilotJob(db, 'daily_events', { now: NOW });
    await runAutopilotJob(db, 'daily_events', { now: later(86400000) });
    expect((await runsOf(late.id)).map((r) => [r.record_type, r.record_id, r.property_id])).toEqual([['tenancy', 'ten-1', 'home-1']]);
    expect((await runsOf(leaving.id)).map((r) => r.record_id)).toEqual(['ten-2']);
    expect((await runsOf(empty.id)).map((r) => r.record_id)).toEqual(['home-3']);
  });

  it('does not call rent late when FreeAgent has not been read since it was due', async () => {
    const late = await on('rent.overdue');
    await db.query("INSERT INTO freeagent_connections (entity_id, access_token, refresh_token, expires_at, last_sync_at) VALUES ('ent', 'x', 'x', now(), '2026-12-03')");
    await runAutopilotJob(db, 'daily_events', { now: NOW });
    expect(await runsOf(late.id)).toHaveLength(0);
    await db.query('DELETE FROM freeagent_connections');
  });

  it('leaves a recipe still if its emails would go at once', async () => {
    const recipe = await createRecipe(db, { name: 'Mail', trigger: { kind: 'event', event: 'statement.received' }, steps: [{ id: 'm', type: 'email.send', config: { to: 'a@example.com', subject: 'Hi', body: 'Hi' } }] });
    process.env.MAIL_WEBHOOK_URL = 'https://mail.example.test';
    try { await emitRecipeEvent(db, 'statement.received', {}, { dedupeKey: 's1' }); } finally { delete process.env.MAIL_WEBHOOK_URL; }
    expect(await runsOf(recipe.id)).toHaveLength(0);
    await emitRecipeEvent(db, 'statement.received', {}, { dedupeKey: 's2' });
    expect(await runsOf(recipe.id)).toHaveLength(1);
  });

  it('starts only for quotes from the amount chosen', async () => {
    const big = await on('quote.received', { minAmount: 250 });
    await emitRecipeEvent(db, 'quote.received', { recordType: 'property', recordId: 'home-1', propertyId: 'home-1', amount: 200 }, { dedupeKey: 'q1' });
    await emitRecipeEvent(db, 'quote.received', { recordType: 'property', recordId: 'home-1', propertyId: 'home-1', amount: 300 }, { dedupeKey: 'q2' });
    expect(await runsOf(big.id)).toHaveLength(1);
  });
});

describe('Waiting for a result', () => {
  const waiting = (config) => createRecipe(db, {
    name: 'Wait', steps: [{ id: 'wait', type: 'wait.event', config, next: { onSuccess: 'good', onTimeout: 'bad' } }, { id: 'good', type: 'log', config: { text: 'Good' }, next: null }, { id: 'bad', type: 'log', config: { text: 'Bad' }, next: null }],
  });
  const wentTo = async (id) => (await getRun(db, id)).stepRuns.map((s) => s.step_id);

  it('goes on when a newer certificate is filed, not for the one already there', async () => {
    await db.query("INSERT INTO compliance_items (id, property_id, rule_key, last_done, next_due) VALUES ('gas-old', 'home-1', 'gas_safety', '2026-01-05', '2027-01-05')");
    const run = await startRun(db, (await waiting({ kind: 'result.certificate', ruleKey: 'gas_safety', timeoutDays: 30 })).id, { recordType: 'property', recordId: 'home-1', now: NOW });
    await go();
    expect(await wentTo(run.id)).toEqual(['wait']);
    expect(new Date((await getRun(db, run.id)).expires_at).getTime()).toBeGreaterThan(later(30 * 86400000).getTime());
    await db.query("INSERT INTO compliance_items (id, property_id, rule_key, last_done, next_due) VALUES ('gas-new', 'home-1', 'gas_safety', '2026-12-21', '2027-12-21')");
    await go(later(86400000));
    expect(await wentTo(run.id)).toEqual(['wait', 'good']);
  });

  it('waits for the whole rent, and takes the other route at the deadline', async () => {
    const recipe = await waiting({ kind: 'result.rent', timeoutDays: 3 });
    const paid = await startRun(db, recipe.id, { recordType: 'property', recordId: 'home-1', now: NOW });
    await db.query("INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue) VALUES ('part', 'ent', 'home-1', '2026-12-20', 400, 'Rent', 'revenue')");
    await go();
    expect(await wentTo(paid.id)).toEqual(['wait']);
    await db.query("INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue) VALUES ('rest', 'ent', 'home-1', '2026-12-21', 500, 'Rent', 'revenue')");
    await go(later(86400000));
    expect(await wentTo(paid.id)).toEqual(['wait', 'good']);
    await db.query("DELETE FROM ledger_lines WHERE id IN ('part', 'rest')");
    const unpaid = await startRun(db, recipe.id, { recordType: 'property', recordId: 'home-1', now: NOW });
    await go();
    await go(later(4 * 86400000));
    expect(await wentTo(unpaid.id)).toEqual(['wait', 'bad']);
  });

  it('goes on once enough of the replies are in', async () => {
    const recipe = await waiting({ kind: 'email.reply', atLeast: 2, timeoutDays: 3 });
    const run = await startRun(db, recipe.id, { recordType: 'property', recordId: 'home-1', now: NOW });
    await go();
    const threads = ['a', 'b', 'c'].map((t) => ({ threadId: t, to: `${t}@example.com` }));
    await db.query("UPDATE recipe_step_runs SET waiting_for = waiting_for || $2::jsonb WHERE run_id = $1 AND status = 'waiting'", [run.id, JSON.stringify({ threadIds: ['a', 'b', 'c'], expectedThreads: threads })]);
    await handleInboundEvent(db, 'email.reply', { threadId: 'a', from: 'a@example.com', subject: 'Price', body: '£100' }, { now: NOW });
    expect(await wentTo(run.id)).toEqual(['wait']);
    await handleInboundEvent(db, 'email.reply', { threadId: 'c', from: 'c@example.com', subject: 'Price', body: '£90' }, { now: NOW });
    expect(await wentTo(run.id)).toEqual(['wait', 'good']);
    expect((await getRun(db, run.id)).stepRuns[0].output.noReply).toHaveLength(1);
  });
});

describe('Steps that update your records', () => {
  const one = async (step, target, dryRun = false) => {
    const recipe = await createRecipe(db, { name: `Do ${step.type}`, steps: [{ id: 'do', ...step }] });
    const run = await startRun(db, recipe.id, { recordType: target[0], recordId: target[1], now: NOW, dryRun });
    await go();
    return { recipe, run: await getRun(db, run.id) };
  };

  it('only offers details each record really has', () => {
    for (const [type, fields] of Object.entries(CHANGEABLE)) for (const f of fields) expect(resource(activityTypes[type]).columns, `${type} ${f.key}`).toContain(f.key);
  });

  it('adds a task to the property, making a project when there is none', async () => {
    const { run } = await one({ type: 'task.add', config: { name: 'Meter reading at {{property.name}}', dueInDays: 7 } }, ['property', 'home-3']);
    expect(run.stepRuns[0].error).toBeNull();
    const task = (await db.query('SELECT t.*, p.property_id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = $1', [run.stepRuns[0].output.taskId])).rows[0];
    expect(task).toMatchObject({ name: 'Meter reading at 3 Sample Street', due_on: '2026-12-27', property_id: 'home-3' });
    const next = await one({ type: 'task.add', config: { name: 'Second' } }, ['property', 'home-3']);
    expect(next.run.stepRuns[0].output.projectId).toBe(task.project_id);
  });

  it('changes an allowed detail, and refuses anything else or a date that is not one', async () => {
    await one({ type: 'record.update', config: { field: 'ended_on', value: '2027-02-28' } }, ['tenancy', 'ten-1']);
    expect((await db.query("SELECT ended_on FROM tenancies WHERE id = 'ten-1'")).rows[0].ended_on).toBe('2027-02-28');
    const audited = (await db.query("SELECT actor FROM audit_log WHERE record_id = 'ten-1' AND action = 'update'")).rows;
    expect(audited).toEqual([{ actor: 'recipe' }]);
    const rent = await one({ type: 'record.update', config: { field: 'rent', value: '1' } }, ['tenancy', 'ten-1']);
    expect(rent.run.status).toBe('failed');
    const words = await one({ type: 'record.update', config: { field: 'ended_on', value: 'end of March' } }, ['tenancy', 'ten-1']);
    expect(words.run.stepRuns[0].error).toMatch(/needs a date/);
  });

  it('files the attachments of an email, but not one already filed elsewhere', async () => {
    await db.query("INSERT INTO emails (id, direction, from_address, subject, received_at, property_id, message_id) VALUES ('mail-1', 'in', 'a@example.com', 'Quote', now(), 'home-1', 'm1@example.com')");
    await db.query(`INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, email_id) VALUES
      ('f1', 'email', 'mail-1', 'quote.pdf', 'application/pdf', 1, 'local', 'k1', 'mail-1'), ('f2', 'property', 'home-2', 'other.pdf', 'application/pdf', 1, 'local', 'k2', 'mail-1')`);
    const { run } = await one({ type: 'file.save', config: { tag: 'quote' } }, ['email', 'mail-1']);
    expect(run.stepRuns[0].output).toMatchObject({ saved: 1, files: ['quote.pdf'] });
    expect((await db.query("SELECT record_type, record_id, tags FROM attachments WHERE id = 'f1'")).rows[0]).toEqual({ record_type: 'property', record_id: 'home-1', tags: ['quote'] });
    expect((await db.query("SELECT record_id FROM attachments WHERE id = 'f2'")).rows[0].record_id).toBe('home-2');
  });

  it('starts another recipe on the same record, but not one that calls without asking, or for ever', async () => {
    const next = await createRecipe(db, { name: 'Next', steps: [log] });
    await one({ type: 'recipe.start', config: { recipeId: next.id } }, ['property', 'home-1']);
    expect((await runsOf(next.id)).map((r) => [r.record_type, r.record_id])).toEqual([['property', 'home-1']]);
    const ring = await createRecipe(db, { name: 'Ring', steps: [{ id: 'ring', type: 'call.place', config: { to: '1', gatherInfoOnly: true } }] });
    expect((await one({ type: 'recipe.start', config: { recipeId: ring.id } }, ['property', 'home-1'])).run.stepRuns[0].error).toMatch(/without asking you first/);
    const a = await createRecipe(db, { name: 'A', steps: [log] });
    const b = await createRecipe(db, { name: 'B', steps: [{ id: 's', type: 'recipe.start', config: { recipeId: a.id } }] });
    await db.query('UPDATE recipes SET steps = $2, version = 2 WHERE id = $1', [a.id, JSON.stringify([{ id: 's', type: 'recipe.start', config: { recipeId: b.id } }])]);
    await startRun(db, a.id, { recordType: 'property', recordId: 'home-1', now: NOW });
    for (let i = 0; i < 8; i += 1) await go(later(i * 600000));
    expect((await runsOf(a.id)).length + (await runsOf(b.id)).length).toBe(4);
  });

  it('adds a one shot’s record to a recipe, with answers, and never twice', async () => {
    const next = await createRecipe(db, { name: 'Follow up', attached_record_type: 'contact', inputs: [{ key: 'topic', label: 'Topic', type: 'text', required: true }], steps: [{ id: 'w', type: 'wait.duration', config: { days: 5 } }] });
    const shot = async (inputs) => {
      const once = await createRecipe(db, { name: 'Once', is_one_shot: true, attached_record_type: 'contact', attached_record_id: 'con-2', steps: [{ id: 'add', type: 'recipe.start', config: { recipeId: next.id, inputs } }] });
      const run = await startRun(db, once.id, { now: NOW });
      await go();
      return (await getRun(db, run.id)).stepRuns[0];
    };
    expect((await shot({})).error).toMatch(/Needs Topic/);
    expect((await shot({ topic: 'About {{contact.name}}' })).output).toMatchObject({ started: true, recipe: 'Follow up' });
    expect((await shot({ topic: 'Again' })).output).toMatchObject({ started: false, already: true });
    const runs = await runsOf(next.id);
    expect(runs.map((r) => [r.record_type, r.record_id, r.inputs.topic])).toEqual([['contact', 'con-2', 'About Alex Sample']]);
  });

  it('changes nothing in a dry run', async () => {
    const tasks = (await db.query('SELECT count(*)::int AS n FROM tasks')).rows[0].n;
    await one({ type: 'task.add', config: { name: 'Pretend' } }, ['property', 'home-3'], true);
    expect((await db.query('SELECT count(*)::int AS n FROM tasks')).rows[0].n).toBe(tasks);
  });
});
