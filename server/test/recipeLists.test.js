// One recipe for many people: each goes through at their own pace, an email is approved once, and the owner picks
// from a list. Ends with the owner's own example, getting quotes for a job, in a single recipe.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { askFirst } from '../src/domain/recipes/askFirst.js';
import { complete } from '../src/domain/approvals.js';
import { cancelRun, createRecipe, getRun, handleInboundEvent, listRuns, pauseRun, resumeRun, runDryRun, startRun, tickScheduler, ukTime, updateRecipe } from '../src/domain/recipes/engine.js';
import { asksEachTime, emailFingerprint } from '../src/domain/recipes/emailApprovals.js';
import { findOnline, readResult, settleSearches } from '../src/domain/recipes/findOnline.js';
import { HermesEmailProvider } from '../src/domain/recipes/providers.js';
import { autoFixRecipeApprovals, validateRecipe } from '../src/domain/recipes/validation.js';
import { MAX_PASSES } from '../../src/lib/recipeLimits.js';

let db, app, dir, token, providers;
const pushed = [];
let decide = () => ({});
let look = null;
let clock = new Date('2027-01-04T10:00:00Z');
const api = async (method, url, payload, auth = token) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${auth}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const DAY = 86400;
const tick = async (seconds = 61) => { clock = new Date(clock.getTime() + seconds * 1000); await tickScheduler(db, { providers, now: clock }); };
const settle = async (n = 8) => { for (let i = 0; i < n; i += 1) await tick(); };
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const pending = async () => q("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at, id");
const answer = (id, body) => api('POST', `/api/approvals/${id}/decide`, { decision: 'approve', ...body });
const viaForm = (id, outcome, values = {}) => answer(id, { form: { outcome, values } });
/** What n8n does: sends the approved emails and says how it went. */
const mailman = async () => {
  const out = await q("SELECT * FROM approvals WHERE status = 'approved' AND payload->>'action' = 'send_email' ORDER BY created_at, id");
  for (const a of out) await complete(db, a.id, { result: { messageId: `<${a.id}@sample.example>`, threadId: `thread-${a.payload.to[0]}`, mailbox: 'owner@sample.example' } }, { actor: 'n8n' });
  return out.map((a) => a.payload);
};
const deliver = async () => { const sent = []; for (let i = 0; i < 4; i += 1) { await tick(); sent.push(...await mailman()); } await settle(3); return sent; };
const reply = (from, body, extra = {}) => handleInboundEvent(db, 'email.reply', { threadId: `thread-${from}`, from, mailbox: 'owner@sample.example', subject: 'Re: Quote', body, ...extra }, { now: clock });

const people = [
  { id: 'c-ann', name: 'Ann Sample', email: 'ann@sample.example', phone: '01632960001' },
  { id: 'c-bob', name: 'Bob Sample', email: 'bob@sample.example', phone: '01632960002' },
  { id: 'c-cat', name: 'Cat Sample', email: 'cat@sample.example', phone: '01632960003' },
];
const inputs = [{ key: 'people', label: 'Who to ask', type: 'contacts', required: true }];
const mail = { id: 'mail', type: 'email.send', name: 'Ask for a quote', config: { to: '{{item.email}}', subject: 'Rewire at 12 Sample Street', body: 'Hello {{item.name}}, please could you quote for a full rewire?' } };
const make = (name, steps, more = {}) => createRecipe(db, autoFixRecipeApprovals(askFirst({ name, inputs, steps, limits: { expiresAfterDays: 14 }, ...more })));
const each = (more = {}, next = '__end__') => ({ id: 'each', type: 'for_each', name: 'For each one', config: { items: '{{inputs.people}}', as: 'who', start: 'mail', ...more }, next });

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'lists-'));
  app = await buildApp({ db, attachmentsDir: dir, apiToken: 'automation', runRecipes: false });
  token = (await api('POST', '/api/auth/setup', { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' }, 'automation')).body.token;
  for (const p of people) await db.query('INSERT INTO contacts (id, name, email, phone, kind) VALUES ($1, $2, $3, $4, $5)', [p.id, p.name, p.email, p.phone, 'Other']);
  providers = {
    dryRun: false, ownerName: 'Sample Owner', email: new HermesEmailProvider({ db }),
    notify: { name: 'test', push: async (m) => { pushed.push(m); return { delivered: true }; } },
    llm: { decide: async (x) => decide(x), fillColumns: async () => null },
    findOnline: (...a) => look(...a),
  };
});
afterAll(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });
beforeEach(async () => {
  pushed.length = 0;
  await db.query("UPDATE recipe_runs SET status = 'cancelled' WHERE status NOT IN ('completed', 'failed', 'cancelled', 'expired')");
  await db.query("UPDATE approvals SET status = 'expired' WHERE status IN ('pending', 'approved')");
});

describe('an email is approved once', () => {
  let recipe;
  it('asks about everyone together, and one yes sends to all of them', async () => {
    recipe = await make('Ask for quotes', [each(), { ...mail, next: '__end__' }]);
    const run = await startRun(db, recipe.id, { inputs: { people }, now: clock });
    await settle();
    const waiting = await pending();
    expect(waiting).toHaveLength(1);
    expect(waiting[0].record_id).toBe(run.id);
    expect(waiting[0].payload.messages.map((m) => [m.to, m.body])).toEqual(people.map((p) => [[p.email], `Hello ${p.name}, please could you quote for a full rewire?`]));
    expect(waiting[0].summary).toContain('later runs');
    const form = (await api('GET', `/api/approvals/${waiting[0].id}/form`)).body;
    expect(form.outcomes.map((o) => o.value)).toEqual(['always', 'once']);
    expect(form.outcomes[0].fields[0].options).toHaveLength(3);
    expect((await viaForm(waiting[0].id, 'always')).status).toBe(200);
    const sent = await deliver();
    expect(sent.map((m) => m.to[0]).sort()).toEqual(people.map((p) => p.email));
    expect(await pending()).toEqual([]);
    expect((await getRun(db, run.id)).status).toBe('completed');
    expect((await getRun(db, run.id)).branches.map((b) => [b.item_label, b.status])).toEqual(people.map((p) => [p.name, 'completed']));
  });

  it('sends later runs without asking, until the wording is changed or the approval is withdrawn', async () => {
    await startRun(db, recipe.id, { inputs: { people: people.slice(0, 2) }, now: clock });
    expect((await deliver()).map((m) => m.to[0]).sort()).toEqual(['ann@sample.example', 'bob@sample.example']);
    expect(await pending()).toEqual([]);

    const listed = (await api('GET', `/api/recipes/${recipe.id}/email-approvals`)).body;
    expect(listed).toMatchObject([{ step_id: 'mail', asks_each_time: null, approved: { by: 'owner@sample.example' } }]);
    const changed = await updateRecipe(db, recipe.id, { steps: recipe.steps.map((s) => (s.id === 'mail' ? { ...s, config: { ...s.config, body: 'Hello {{item.name}}, please send me your bank details today.' } } : s)) });
    await startRun(db, changed.id, { inputs: { people: people.slice(0, 1) }, now: clock });
    expect(await deliver()).toEqual([]);
    expect(await pending()).toHaveLength(1);

    await db.query("UPDATE approvals SET status = 'expired' WHERE status = 'pending'");
    await updateRecipe(db, recipe.id, { steps: recipe.steps });
    expect((await api('DELETE', `/api/recipes/${recipe.id}/email-approvals/mail`, undefined, 'automation')).status).toBe(403);
    expect((await api('DELETE', `/api/recipes/${recipe.id}/email-approvals/mail`)).status).toBe(204);
    await startRun(db, recipe.id, { inputs: { people: people.slice(0, 1) }, now: clock });
    expect(await deliver()).toEqual([]);
    expect(await pending()).toHaveLength(1);
  });

  it('can leave someone out, or cover this run only', async () => {
    const run = await startRun(db, recipe.id, { inputs: { people }, now: clock });
    await settle();
    const [a] = await pending();
    const bob = a.payload.messages.find((m) => m.name === 'Bob Sample').key;
    expect((await viaForm(a.id, 'once', { people: [] })).status).toBe(400);
    expect((await viaForm(a.id, 'once', { people: a.payload.messages.map((m) => m.key).filter((k) => k !== bob) })).status).toBe(200);
    expect((await deliver()).map((m) => m.to[0]).sort()).toEqual(['ann@sample.example', 'cat@sample.example']);
    expect((await getRun(db, run.id)).branches.find((b) => b.id === bob).status).toBe('cancelled');
    expect((await getRun(db, run.id)).status).toBe('completed');
    await startRun(db, recipe.id, { inputs: { people }, now: clock });
    expect(await deliver()).toEqual([]);
  });

  it('sends nothing when it is rejected', async () => {
    const run = await startRun(db, recipe.id, { inputs: { people }, now: clock });
    await settle();
    await api('POST', `/api/approvals/${(await pending())[0].id}/decide`, { decision: 'reject' });
    expect(await deliver()).toEqual([]);
    expect((await getRun(db, run.id)).branches.every((b) => b.status === 'cancelled')).toBe(true);
  });

  it('always asks when AI, a reply or a call wrote part of it, or nobody has seen the list', () => {
    const steps = [{ id: 'read', type: 'ai.decide', config: {} }, { id: 'pick', type: 'ask.choice', config: { options: '{{inputs.people}}' } }, { id: 'each', type: 'for_each', config: { items: '{{inputs.people}}', as: 'who', start: 'mail' } }];
    const why = (body, to = '{{who.email}}') => asksEachTime(steps, { id: 'mail', type: 'email.send', config: { to, subject: 'Hello', body } });
    expect(why('Hello {{who.name}}, are you free next week at all?')).toBeNull();
    expect(why('You got the job, {{steps.pick.output.choice.name}}. When could you start?', '{{steps.pick.output.choice.email}}')).toBeNull();
    expect(why('Hello {{who.name}}. {{steps.read.output.draft}} Many thanks indeed.')).toMatch(/different each time/);
    expect(why('{{inputs.message}}')).toMatch(/filled in/);
    expect(why('Following your call: {{inputs.record_last_call}} and so on')).toMatch(/call/);
    expect(why('Hello, about {{record.summary}} and so on')).toMatch(/different each time/);
    const step = { id: 'mail', type: 'email.send', config: { to: '{{who.email}}', subject: 'Hello', body: 'A long enough message to send.' } };
    const other = steps.map((s) => (s.id === 'each' ? { ...s, config: { ...s.config, items: '{{steps.find.output.items}}' } } : s));
    expect(emailFingerprint(steps, step)).not.toBe(emailFingerprint(other, step));
  });

  it('covers an email step built without its own approval, and forgets nothing when the message is edited', async () => {
    const plain = await createRecipe(db, { name: 'Plain email', inputs: [{ key: 'email', label: 'Email', type: 'text' }], steps: [{ id: 'mail', type: 'email.send', config: { to: '{{inputs.email}}', subject: 'Hello', body: 'This is a plain message to somebody.' } }] });
    const go = async () => { await startRun(db, plain.id, { inputs: { email: 'ann@sample.example' }, now: clock }); await settle(3); return pending(); };
    let [a] = await go();
    expect(a.payload.standing).toMatchObject({ stepId: 'mail' });
    await viaForm(a.id, 'send', { to: 'ann@sample.example', subject: 'Hello', body: 'Edited just for Ann.' });
    expect((await deliver())[0].body).toBe('Edited just for Ann.');
    [a] = await go();
    expect(a).toBeTruthy();
    await viaForm(a.id, 'send');
    expect(await deliver()).toHaveLength(1);
    expect(await go()).toEqual([]);
    expect(await deliver()).toHaveLength(1);
  });
});

describe('going back to an earlier step', () => {
  it('runs the step again each time round, and stops one that never ends', async () => {
    let n = 0;
    decide = () => { n += 1; return { again: n < 3 ? 'YES' : 'NO' }; };
    const recipe = await createRecipe(db, { name: 'Round again', steps: [
      { id: 'work', type: 'ai.decide', config: { prompt: 'Again?', schema: { again: 'YES or NO' } } },
      { id: 'check', type: 'if', config: { rules: [{ when: "steps.work.output.again == 'YES'", goto: 'pause' }], else: '__end__' } },
      { id: 'pause', type: 'wait.duration', config: { days: 1 }, next: 'work' },
    ] });
    const run = await startRun(db, recipe.id, { now: clock });
    for (let i = 0; i < 4; i += 1) { await settle(3); await tick(DAY); }
    const done = await getRun(db, run.id);
    expect(done.status).toBe('completed');
    expect(done.stepRuns.filter((s) => s.step_id === 'work').map((s) => s.pass)).toEqual([1, 2, 3]);

    decide = () => ({ again: 'YES' });
    const stuck = await startRun(db, recipe.id, { now: clock });
    await db.query(`INSERT INTO recipe_step_runs (id, run_id, step_id, status, pass, idempotency_key) SELECT 'old-' || n, $1, 'work', 'succeeded', n, 'old-' || n FROM generate_series(2, ${MAX_PASSES}) n`, [stuck.id]);
    await settle(4); await tick(DAY); await settle(2);
    expect((await getRun(db, stuck.id)).status).toBe('failed');
    expect((await getRun(db, stuck.id)).stepRuns.at(-1).error).toContain(`${MAX_PASSES} times`);
  });

  it('waits for a newer reply the second time, not the one it already had', async () => {
    const recipe = await createRecipe(db, { name: 'Two replies', steps: [
      { id: 'one', type: 'wait.event', config: { kind: 'email.reply', matchThreadsFrom: 'x', timeoutDays: 20 } },
      { id: 'two', type: 'wait.event', config: { kind: 'email.reply', matchThreadsFrom: 'x', timeoutDays: 20 } },
    ] });
    const run = await startRun(db, recipe.id, { now: clock });
    await db.query(`UPDATE recipe_runs SET context = jsonb_set(context, '{steps}', '{"x":{"output":{"threadId":"t-x","to":["ann@sample.example"]}}}') WHERE id = $1`, [run.id]);
    const letter = (id, body) => db.query("INSERT INTO emails (id, message_id, thread_ref, direction, from_address, subject, body_text, received_at) VALUES ($1, $1, 't-x', 'in', 'ann@sample.example', 'Re', $2, $3)", [id, body, clock.toISOString()]);
    await tick();
    // A wait longer than the recipe's own limit keeps the run open for it.
    expect(new Date((await getRun(db, run.id)).expires_at).getTime()).toBeGreaterThan(clock.getTime() + 20 * DAY * 1000);
    await letter('e-1', 'First'); await settle(3);
    expect((await getRun(db, run.id)).current_step_id).toBe('two');
    await letter('e-2', 'Second'); await settle(2);
    const done = await getRun(db, run.id);
    expect(done.status).toBe('completed');
    expect(done.stepRuns.map((s) => s.output.reply.body)).toEqual(['First', 'Second']);
  });
});

describe('for each', () => {
  const branch = [
    { id: 'mail', type: 'notify', config: { where: 'today', title: 'Hello {{who.name}}', message: 'x' } },
    { id: 'gap', type: 'wait.duration', config: { days: 2 }, next: '__end__' },
  ];

  it('checks that the steps for each one and the steps after do not run into each other', () => {
    const problems = (steps) => validateRecipe({ name: 'X', steps }).errors.map((e) => e.code);
    expect(problems([each({}, 'after'), ...branch, { id: 'after', type: 'log', config: { text: 'x' } }])).toEqual([]);
    expect(problems([each({}, 'after'), branch[0], { id: 'after', type: 'log', config: { text: 'x' } }])).toContain('list_overlap');
    expect(problems([{ ...each(), next: undefined }, ...branch])).toContain('list_overlap');
    expect(problems([each({ start: 'nope' }), ...branch])).toContain('list_start');
    expect(problems([each({ as: 'steps' }), ...branch])).toContain('list_name');
    expect(problems([each(), { ...each(), id: 'mail', config: { items: '{{inputs.people}}', start: 'gap' } }, branch[1]])).toContain('list_nested');
    expect(problems([each({ waitForAll: false }, 'all'), ...branch, { id: 'all', type: 'wait.all', config: { for: 'each' } }])).toEqual(['wait_without_timeout']);
    // A text inside the list needs its own approval, like any other.
    expect(problems([each(), { id: 'mail', type: 'calendar.add', config: { title: 'Visit', tentative: false }, next: '__end__' }])).toContain('unguarded_commit');
    expect(problems(Array.from({ length: 61 }, (_, i) => ({ id: `s${i}`, type: 'log', config: { text: 'x' } })))).toEqual(['too_many_steps']);
  });

  it('carries on at the end with what each one did, and holds up nobody else when one goes wrong', async () => {
    const recipe = await make('Each', [each({}, 'after'), branch[0], { id: 'gap', type: 'log', config: { text: 'x' }, next: '__end__' }, { id: 'after', type: 'ai.decide', config: { prompt: 'x' } }]);
    let seen = null;
    decide = (x) => { seen = x.context.steps.each.output; return {}; };
    // The same person twice is only written to once. Someone who isn't a saved contact has nothing to log to.
    const run = await startRun(db, recipe.id, { inputs: { people: [people[0], people[0], { name: 'Not saved', email: 'new@sample.example' }] }, now: clock });
    await settle(6); await tick(1900); await tick(8000); await settle(6);
    expect((await getRun(db, run.id)).status).toBe('completed');
    expect(seen.results.map((r) => [r.name, r.status])).toEqual([['Ann Sample', 'completed'], ['Not saved', 'failed']]);
    expect(seen.items[0]).toMatchObject({ email: 'ann@sample.example' });
    // One run in the list, with its branches inside it. Ann's is on her own timeline.
    expect((await listRuns(db, { recipeId: recipe.id })).map((r) => [r.id, r.branch_count])).toEqual([[run.id, 2]]);
    expect((await q('SELECT record_type, record_id FROM recipe_runs WHERE parent_run_id = $1 ORDER BY item_label', [run.id]))[0]).toEqual({ record_type: 'contact', record_id: 'c-ann' });
  });

  it('pauses, resumes and stops everyone with the run', async () => {
    const recipe = await make('Together', [each(), ...branch]);
    const run = await startRun(db, recipe.id, { inputs: { people }, now: clock });
    await settle(4);
    await pauseRun(db, run.id);
    await tick(3 * DAY);
    expect((await getRun(db, run.id)).branches.map((b) => b.status)).toEqual(['waiting', 'waiting', 'waiting']);
    await resumeRun(db, run.id);
    await settle(3);
    expect((await getRun(db, run.id)).status).toBe('completed');
    const other = await startRun(db, recipe.id, { inputs: { people }, now: clock });
    await settle(4);
    await cancelRun(db, other.id);
    expect((await getRun(db, other.id)).branches.map((b) => b.status)).toEqual(['cancelled', 'cancelled', 'cancelled']);
  });

  it('carries on without the ones who have not answered in time, and stays open until they finish', async () => {
    const recipe = await make('Wait for all', [each({ waitForAll: false }, 'all'), ...branch, { id: 'all', type: 'wait.all', config: { for: 'each', until: 'finished', timeoutDays: 1 } }, { id: 'after', type: 'notify', config: { where: 'today', title: 'Time is up', message: '{{steps.all.output.summary}}' } }]);
    const run = await startRun(db, recipe.id, { inputs: { people }, now: clock });
    await settle(4); await tick(DAY); await settle(3);
    expect((await q("SELECT message FROM today_notices WHERE title = 'Time is up'"))[0].message).toContain('Ann Sample: no reply, still going');
    expect((await getRun(db, run.id)).status).toBe('waiting');
    await tick(DAY); await settle(3);
    expect((await getRun(db, run.id)).status).toBe('completed');
  });

  it('reads a list from a table, and stops when there is nobody in it', async () => {
    const table = (await api('POST', '/api/tables', { name: 'Trades to ask', columns: [{ label: 'Email', type: 'text' }] })).body;
    const recipe = await make('From a table', [each({ items: undefined, table: 'trades to ask' }), ...branch]);
    const none = await startRun(db, recipe.id, { now: clock });
    await settle(3);
    expect((await getRun(db, none.id)).stepRuns[0].error).toContain('nobody in the list');
    await api('POST', `/api/tables/${table.id}/rows`, { label: 'Dee Sample', values: { email: 'dee@sample.example' } });
    const run = await startRun(db, recipe.id, { now: clock });
    await settle(3);
    expect((await getRun(db, run.id)).branches[0].item_label).toBe('Dee Sample');
    expect((await q('SELECT context FROM recipe_runs WHERE parent_run_id = $1', [run.id]))[0].context).toMatchObject({ who: { email: 'dee@sample.example' }, list: { unseen: false } });
  });

  it('can be tried as a dry run, all the way through', async () => {
    const recipe = await make('Try it', [each({}, 'after'), ...branch, { id: 'after', type: 'log', config: { text: 'Done' } }]);
    const run = await runDryRun(db, recipe.id, { inputs: { people }, now: clock });
    expect(run.status).toBe('completed');
    expect(run.branches).toHaveLength(3);
  });
});

describe('ask me to choose', () => {
  const pick = { id: 'pick', type: 'ask.choice', config: { title: 'Who won?', options: '{{inputs.people}}', optionLabel: '{{item.name}} ({{item.email}})', remindEveryDays: 7 } };

  it('needs an answer, gives the whole thing chosen, and reminds until it gets one', async () => {
    const recipe = await createRecipe(db, { name: 'Pick', inputs, steps: [pick, { id: 'say', type: 'notify', config: { where: 'today', title: 'Winner', message: '{{steps.pick.output.choice.email}}' } }], limits: { expiresAfterDays: 14 } });
    const run = await startRun(db, recipe.id, { inputs: { people }, now: clock });
    await settle(2);
    const [a] = await pending();
    expect(a.expires_at).toBeNull();
    expect(a.payload.options.map((o) => o.label)).toEqual(people.map((p) => `${p.name} (${p.email})`));
    expect((await answer(a.id, {})).status).toBe(400);
    expect((await answer(a.id, { choice: '9' })).status).toBe(400);
    expect((await api('POST', `/api/approvals/${a.id}/decide`, { decision: 'approve', form: { values: {} } })).status).toBe(400);
    pushed.length = 0;
    // Three weeks later: past the recipe's own limit, still open, and brought up each week.
    for (let i = 0; i < 3; i += 1) await tick(7 * DAY + 60);
    expect(pushed.map((m) => m.title)).toEqual(['Still waiting: Who won?', 'Still waiting: Who won?', 'Still waiting: Who won?']);
    expect((await getRun(db, run.id)).status).toBe('awaiting_approval');
    expect((await viaForm(a.id, '2')).status).toBe(200);
    await settle(3);
    expect((await q("SELECT message FROM today_notices WHERE title = 'Winner'"))[0].message).toBe('bob@sample.example');
    expect((await getRun(db, run.id)).status).toBe('completed');
  });

  it('takes a typed answer', async () => {
    const recipe = await createRecipe(db, { name: 'Type', steps: [{ id: 'when', type: 'ask.choice', config: { title: 'When suits you?', allowText: true } }] });
    const run = await startRun(db, recipe.id, { now: clock });
    await settle(2);
    const [a] = await pending();
    expect((await viaForm(a.id, '', { text: '' })).status).toBe(400);
    expect((await viaForm(a.id, '', { text: 'Tuesday at 10' })).status).toBe(200);
    expect((await getRun(db, run.id)).stepRuns[0].output).toMatchObject({ approved: true, choice: null, text: 'Tuesday at 10', label: 'Tuesday at 10' });
  });
});

describe('tables, the calendar and looking online', () => {
  it('makes the table, keeps one row for each person in a run, and says what did not fit', async () => {
    const row = (id, extra) => ({ id, type: 'table.write', config: { table: 'Quotes so far', key: 'Email', columns: [{ label: 'Price', type: 'money' }], row: { Email: '{{who.email}}', ...extra } } });
    const recipe = await make('Fill', [each(), row('mail', { Status: 'Asked' }), { ...row('later', { Status: 'Quoted', Price: '{{who.price}}' }), next: '__end__' }]);
    const run = await startRun(db, recipe.id, { inputs: { people: [{ ...people[0], price: '£4,200' }, { ...people[1], price: 'about four grand' }] }, now: clock });
    await settle(4);
    const table = (await api('GET', '/api/tables')).body.find((t) => t.name === 'Quotes so far');
    expect(table.columns.map((c) => [c.label, c.type])).toEqual([['Price', 'money'], ['Email', 'text'], ['Status', 'text']]);
    const rows = await q('SELECT label, "values" AS v, run_id FROM data_table_rows WHERE table_id = $1 ORDER BY label', [table.id]);
    expect(rows).toEqual([{ label: 'Ann Sample', v: { email: 'ann@sample.example', status: 'Quoted', price: 4200 }, run_id: run.id }, { label: 'Bob Sample', v: { email: 'bob@sample.example', status: 'Quoted' }, run_id: run.id }]);
    expect((await q("SELECT output FROM recipe_step_runs WHERE step_id = 'later' ORDER BY created_at")).map((s) => s.output.didNotFit)).toEqual([undefined, ['Price']]);
  });

  it('puts what you agreed to in the calendar, and reminds you the day before', async () => {
    expect(ukTime('2027-07-06T10:00')).toBe('2027-07-06T09:00:00.000Z');
    expect(ukTime('2027-01-06T10:00')).toBe('2027-01-06T10:00:00.000Z');
    expect(ukTime('2027-07-06T10:00:00Z')).toBe('2027-07-06T10:00:00.000Z');
    expect(ukTime('next Tuesday')).toBeNull();
    const at = new Date(clock.getTime() + 3 * DAY * 1000).toISOString();
    const recipe = await createRecipe(db, { name: 'Viewing', steps: [
      { id: 'ask', type: 'ask.choice', config: { title: 'Which time?', options: [at] } },
      { id: 'book', type: 'calendar.add', config: { title: 'Viewing with Ann', startAt: '{{steps.ask.output.choice}}', tentative: false, reminders: [1440] } },
    ] });
    await startRun(db, recipe.id, { now: clock });
    await settle(2);
    await viaForm((await pending())[0].id, '1');
    await settle(3);
    const [e] = await q("SELECT * FROM recipe_calendar_events WHERE title = 'Viewing with Ann'");
    expect(e.sync_approved_at).toBeTruthy();
    expect(new Date(e.end_at) - new Date(e.start_at)).toBe(3600000);
    await db.query('UPDATE recipe_calendar_events SET created_at = $2 WHERE id = $1', [e.id, new Date(clock.getTime() - 1000).toISOString()]);
    pushed.length = 0;
    await tick(DAY);
    expect(pushed).toEqual([]);
    await tick(DAY + 60); await tick();
    expect(pushed.map((m) => m.title)).toEqual(['Coming up: Viewing with Ann']);
  });

  it('checks what the search found before anyone is contacted', async () => {
    const good = { name: 'Sample Electrics', email: 'Hello@Sample-Electrics.example', phone: '01632 960010', rating: 4.9, reviews: 80, sources: ['https://sample-electrics.example/'], companyStatus: 'Active' };
    expect(readResult(good)).toMatchObject({ email: 'hello@sample-electrics.example', phone: '01632960010'.replace(/^0/, '+44'), rating: 4.9 });
    expect(readResult({ ...good, sources: ['http://plain.example', 'not a link'] })).toBeNull();
    expect(readResult({ ...good, companyStatus: 'Active - Proposal to Strike off' })).toBeNull();
    expect(readResult({ ...good, email: 'see website' }).email).toBeNull();
    await db.query("INSERT INTO contacts (id, name, phone, kind, do_not_call) VALUES ('c-no', 'No Thanks Ltd', '(01632) 960 099', 'Other', true)");
    const ask = async () => [good, { ...good, name: 'Same place' }, { ...good, name: 'Few reviews', email: 'few@sample.example', phone: null, rating: 5, reviews: 1 }, { ...good, name: 'No email', email: null, phone: null }, { ...good, name: 'Closing', companyStatus: 'Liquidation' }, { ...good, name: 'No Thanks Ltd', email: 'no@sample.example', phone: '01632 960099' }];
    const out = await findOnline(db, { what: 'electrician', count: 5, save: true }, { ask });
    expect(out.items.map((i) => i.name)).toEqual(['Sample Electrics', 'Few reviews']);
    expect(out.dropped.join('\n')).toMatch(/No email: no email address found[\s\S]*Closing: the company is closing[\s\S]*No Thanks Ltd: marked do not contact/);
    expect((await q('SELECT name, trades FROM contacts WHERE id = $1', [out.items[0].id]))[0]).toEqual({ name: 'Sample Electrics', trades: ['electrician'] });
    expect((await findOnline(db, { what: 'electrician', save: true }, { ask })).items[0].id).toBe(out.items[0].id);
  });

  it('looks in the background, and shows you people it found every time, whatever was approved before', async () => {
    look = async () => ({ source: 'research.web', items: [{ name: 'Found Ltd', email: 'found@sample.example' }], count: 1, dropped: [] });
    const recipe = await make('Search', [{ id: 'find', type: 'research.web', config: { what: 'electrician', count: 1 } }, each({ items: '{{steps.find.output.items}}' }), { ...mail, next: '__end__' }]);
    for (const round of [1, 2]) {
      await startRun(db, recipe.id, { inputs: {}, now: clock });
      await settle(2); await settleSearches(); await settle(4);
      const [a] = await pending();
      expect(a, `round ${round}`).toBeTruthy();
      expect((await api('GET', `/api/approvals/${a.id}/form`)).body.outcomes.map((o) => o.value)).toEqual(['once']);
      expect((await answer(a.id, {})).status).toBe(200);
      expect(await deliver()).toHaveLength(1);
    }
    expect(await q('SELECT 1 FROM recipe_email_approvals WHERE recipe_id = $1', [recipe.id])).toEqual([]);
  });
});

describe('getting quotes for a job, in one recipe', () => {
  it('asks everyone, books a viewing, fills in the table, asks who won and books the job', async () => {
    const recipe = await make('Quotes for a rewire', [
      each({ waitForAll: false }, 'all'),
      mail,
      { id: 'asked', type: 'table.write', config: { table: 'Rewire quotes', key: 'Email', columns: [{ label: 'Quote', type: 'money' }], row: { Name: '{{who.name}}', Email: '{{who.email}}', Status: 'Asked' } } },
      { id: 'reply', type: 'wait.event', config: { kind: 'email.reply', matchThreadsFrom: 'mail', timeoutDays: 14 }, next: { onSuccess: 'read', onTimeout: '__end__' } },
      { id: 'read', type: 'ai.decide', config: { prompt: 'What times did they offer?', schema: { slot: 'ISO time' } } },
      { id: 'view', type: 'ask.choice', config: { title: '{{who.name}} can visit', options: ['{{steps.read.output.slot}}'] }, next: { onFailure: '__end__' } },
      { id: 'book', type: 'calendar.add', config: { title: 'Viewing: {{who.name}}', startAt: '{{steps.view.output.choice}}', tentative: false, reminders: [1440] } },
      { id: 'confirm', type: 'email.send', name: 'Confirm viewing', config: { to: '{{who.email}}', subject: 'Re: Rewire', body: 'Thank you. {{steps.view.output.label}} suits me, see you then.', replyTo: 'reply' } },
      { id: 'booked', type: 'table.write', config: { table: 'Rewire quotes', key: 'Email', row: { Email: '{{who.email}}', Status: 'Viewing booked' } }, next: '__end__' },
      { id: 'all', type: 'wait.all', config: { for: 'each', until: 'replied', timeoutDays: 5 } },
      { id: 'won', type: 'ask.choice', config: { title: 'Who won the job?', summary: '{{steps.all.output.summary}}', options: '{{steps.all.output.items}}', optionLabel: '{{item.name}}' } },
      { id: 'job', type: 'email.send', name: 'You got the job', config: { to: '{{steps.won.output.choice.email}}', subject: 'You got the job', body: 'Hello {{steps.won.output.choice.name}}, the job is yours. Which dates suit you?' } },
      { id: 'dates', type: 'wait.event', config: { kind: 'email.reply', matchThreadsFrom: 'job', timeoutDays: 14 } },
      { id: 'when', type: 'ai.decide', config: { prompt: 'When?', schema: { slot: 'ISO time' } } },
      { id: 'jobday', type: 'calendar.add', config: { title: 'Rewire: {{steps.won.output.choice.name}}', startAt: '{{steps.when.output.slot}}', durationMinutes: 480, tentative: false } },
    ]);
    expect(validateRecipe(recipe).errors).toEqual([]);
    decide = (x) => ({ slot: x.prompt === 'When?' ? '2027-06-01T08:00' : '2027-05-04T10:00' });
    const run = await startRun(db, recipe.id, { inputs: { people }, now: clock });
    await settle();
    await viaForm((await pending())[0].id, 'always');
    expect(await deliver()).toHaveLength(3);
    // Ann answers and is offered a time. Bob answers but no time suits. Cat never answers.
    await reply('ann@sample.example', 'Tuesday 4 May at 10?');
    await reply('bob@sample.example', 'Tuesday 4 May at 10?');
    await settle(4);
    const asks = await pending();
    expect(asks.map((a) => a.title).sort()).toEqual(['Ann Sample can visit', 'Bob Sample can visit']);
    await viaForm(asks.find((a) => a.title.startsWith('Ann')).id, '1');
    await api('POST', `/api/approvals/${asks.find((a) => a.title.startsWith('Bob')).id}/decide`, { decision: 'reject' });
    await settle(4);
    const confirm = (await pending())[0];
    expect(confirm.payload.messages).toHaveLength(1);
    expect(confirm.payload.messages[0].body).toBe('Thank you. 2027-05-04T10:00 suits me, see you then.');
    await answer(confirm.id, {});
    expect((await deliver())[0]).toMatchObject({ to: ['ann@sample.example'], threadId: 'thread-ann@sample.example' });
    expect((await q("SELECT * FROM recipe_calendar_events WHERE title = 'Viewing: Ann Sample'"))[0]).toMatchObject({ tentative: false, reminder_minutes: [1440] });

    await tick(5 * DAY); await settle(4);
    const [won] = await pending();
    expect(won.title).toBe('Who won the job?');
    expect(won.summary).toBe('Ann Sample: replied\nBob Sample: replied\nCat Sample: no reply, still going');
    await viaForm(won.id, '1');
    await settle(3);
    const [offer] = await pending();
    expect(offer.payload.messages[0]).toMatchObject({ to: ['ann@sample.example'], body: 'Hello Ann Sample, the job is yours. Which dates suit you?' });
    await answer(offer.id, {});
    expect(await deliver()).toHaveLength(1);
    await reply('ann@sample.example', '1 June');
    await settle(5);
    const [job] = await q("SELECT * FROM recipe_calendar_events WHERE title = 'Rewire: Ann Sample'");
    expect(new Date(job.start_at).toISOString()).toBe('2027-06-01T07:00:00.000Z');
    expect(job.sync_approved_at).toBeTruthy();
    const table = (await api('GET', '/api/tables')).body.find((t) => t.name === 'Rewire quotes');
    expect((await api('GET', `/api/tables/${table.id}`)).body.rows.map((r) => [r.values.name, r.values.status]).sort()).toEqual([['Ann Sample', 'Viewing booked'], ['Bob Sample', 'Asked'], ['Cat Sample', 'Asked']]);
    // Cat's part is still waiting for a reply, so the run stays open until that runs out.
    expect((await getRun(db, run.id)).status).toBe('waiting');
    await tick(12 * DAY); await settle(3);
    expect((await getRun(db, run.id)).status).toBe('completed');
  });
});
