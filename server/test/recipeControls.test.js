// Owner controls over recipe runs: call hours, run now, re-run, retry, continue, Today notices,
// record tags and the call brief (F-298 to F-310).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { processCallEvent, refineCallBrief } from '../src/domain/recipes/calls.js';
import { continueRun, createRecipe, dismissTodayNotice, getRun, handleCallStepWake, listRecipes, listTodayNotices, recheckHeldCalls, retryStep, runStepNow, startRun, tickScheduler, updateRecipe } from '../src/domain/recipes/engine.js';
import { isWithinCallHours, nextAllowedCallTime } from '../src/domain/recipes/safety.js';

let db, app, dir, token, contact;
const at = (iso) => new Date(iso);
const NIGHT = at('2026-12-21T22:00:00Z'); // a Monday
const later = (d, seconds) => new Date(d.getTime() + seconds * 1000);
const calls = [];

const providers = {
  dryRun: false,
  ownerName: 'Sample Owner',
  calls: { name: 'test', placeCall: async (c) => { calls.push(c); return { provider: 'test', providerCallId: `call-${calls.length}` }; } },
  email: { send: async () => { throw Object.assign(new Error('Mail server said no.'), { noRetry: true }); } },
  notify: { name: 'test', push: async () => ({ delivered: true }) },
};
const tick = (run, now) => tickScheduler(db, { providers, onlyRunId: run.id, now, checkCronTriggers: false });
const limits = (value) => db.query("UPDATE settings SET value = $1 WHERE key = 'recipe_limits'", [JSON.stringify({ maxCallsPerDay: 0, maxAttemptsPerContactPerDay: 0, ...value })]);
const api = async (method, url, payload, auth = token) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${auth}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const callStep = { id: 'call', type: 'call.place', config: { to: '{{contact.phone}}', contactName: '{{contact.name}}', brief: 'Ask {{contact.name}} for a date' } };
const oneShot = (steps, extra = {}) => createRecipe(db, {
  name: 'Sample one shot', is_one_shot: true, attached_record_type: 'contact', attached_record_id: contact.id, steps, ...extra,
});
/** Starts a run and takes it past the 20-second countdown of its first step. */
async function begin(recipe, now, options = {}) {
  const run = await startRun(db, recipe.id, { now, ...options });
  await tick(run, now);
  await tick(run, later(now, 21));
  return getRun(db, run.id);
}

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'recipe-controls-'));
  app = await buildApp({ db, attachmentsDir: dir, apiToken: 'automation', runRecipes: false });
  token = (await api('POST', '/api/auth/setup', { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' }, 'automation')).body.token;
  contact = (await api('POST', '/api/contacts', { name: 'Sample Roofer', phone: '+447700900123', email: 'roofer@sample.example' })).body;
  // These are about when a call is made, not whether it may be (messageApproval.test.js).
  expect((await api('PUT', '/api/message-approval', { ways: { recipe_call: 'send' } })).status).toBe(200);
});
beforeEach(async () => { calls.length = 0; await limits({ callHours: { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] } }); });
afterAll(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });

describe('daily limit for each contact', () => {
  it('holds back automated recipes, and never a one-shot', async () => {
    const day = at('2026-12-21T11:00:00Z');
    const anyTime = { callHours: { start: '00:00', end: '23:59', days: [1, 2, 3, 4, 5, 6, 7] } };
    await limits({ ...anyTime, maxAttemptsPerContactPerDay: 1 });
    await db.query(`INSERT INTO call_records (id, direction, provider, provider_call_id, to_number, contact_id, started_at)
      VALUES (gen_random_uuid(), 'outbound', 'test', 'limit-1', $1, $2, $3)`, [contact.phone, contact.id, day.toISOString()]);
    const auto = await createRecipe(db, { name: 'Sample automated caller', enabled: true, steps: [callStep] });
    const held = await begin(auto, day, { record_type: 'contact', record_id: contact.id });
    expect(calls).toHaveLength(0);
    expect(JSON.stringify(held)).toContain('contact_daily_limit');

    await begin(await oneShot([callStep]), day);
    expect(calls).toHaveLength(1);
    await db.query("DELETE FROM call_records WHERE provider_call_id = 'limit-1'");
  });
});

describe('call hours', () => {
  it('understands all-day and overnight windows', () => {
    const every = [1, 2, 3, 4, 5, 6, 7];
    expect(isWithinCallHours(NIGHT, { start: '00:00', end: '00:00', days: every })).toBe(true);
    expect(isWithinCallHours(at('2026-12-21T23:59:30Z'), { start: '00:00', end: '23:59', days: every })).toBe(true);
    const lateMonday = { start: '20:00', end: '02:00', days: [1] };
    expect(isWithinCallHours(at('2026-12-22T01:30:00Z'), lateMonday)).toBe(true);
    expect(isWithinCallHours(at('2026-12-23T01:30:00Z'), lateMonday)).toBe(false);
    expect(nextAllowedCallTime(at('2026-12-22T03:00:00Z'), lateMonday)).toBe('2026-12-28T20:00:00.000Z');
  });

  it('finds the first time that suits every window, or none', () => {
    const settings = { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5] };
    expect(nextAllowedCallTime(NIGHT, [settings, { start: '14:00', end: '16:00', days: [3] }])).toBe('2026-12-23T14:00:00.000Z');
    expect(nextAllowedCallTime(NIGHT, [settings, { start: '19:00', end: '20:00', days: [1] }])).toBeNull();
  });

  it('uses the hours in Settings as they are now, not a copy from when the recipe was saved (F-310)', async () => {
    const recipe = await oneShot([callStep]);
    expect(recipe.limits.callHours).toBeUndefined();
    const run = await begin(recipe, NIGHT);
    expect(calls).toHaveLength(0);
    const held = run.stepRuns[0];
    expect(held).toMatchObject({ status: 'pending', defer_reason: 'call_hours', error: 'Outside the call hours in Settings (09:00–18:00, Mon–Sat).' });
    expect(new Date(held.wake_at).toISOString()).toBe('2026-12-22T09:00:00.000Z');

    await limits({ callHours: { start: '08:00', end: '23:00', days: [1, 2, 3, 4, 5, 6, 7] } });
    expect(await recheckHeldCalls(db, { now: later(NIGHT, 60) })).toBe(1);
    await tick(run, later(NIGHT, 70)); // still counting down, so the owner can stop it
    expect(calls).toHaveLength(0);
    await tick(run, later(NIGHT, 81));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ to: '+447700900123', contactName: 'Sample Roofer', brief: 'Ask Sample Roofer for a date' });
  });

  it('places a held call by itself when the hours open, even if the run would have expired (F-303)', async () => {
    const run = await begin(await oneShot([callStep]), NIGHT);
    await db.query('UPDATE recipe_runs SET expires_at = $2 WHERE id = $1', [run.id, '2026-12-22T01:00:00Z']);
    await db.query('UPDATE recipe_step_runs SET wake_at = $2 WHERE run_id = $1', [run.id, later(NIGHT, 30).toISOString()]);
    await tick(run, later(NIGHT, 31));
    await tick(run, at('2026-12-22T08:59:00Z'));
    expect(calls).toHaveLength(0);
    // The sweep the server runs by itself, with no run named.
    await tickScheduler(db, { providers, now: at('2026-12-22T09:00:01Z') });
    expect(calls).toHaveLength(1);
  });

  it('calls at any time once the owner turns the hours off (F-305)', async () => {
    const set = await api('PUT', '/api/settings/limits', { callAnyTime: true });
    expect(set.body.callAnyTime).toBe(true);
    await begin(await oneShot([callStep]), NIGHT);
    expect(calls).toHaveLength(1);
  });

  it('still keeps hours the owner chose for one recipe, and says so', async () => {
    await limits({ callAnyTime: true });
    const recipe = await oneShot([callStep], { limits: { callHours: { start: '10:00', end: '12:00', days: [2] } } });
    const run = await begin(recipe, NIGHT);
    expect(run.stepRuns[0].error).toBe('Outside this recipe’s own call hours (10:00–12:00, Tue).');
    expect(new Date(run.stepRuns[0].wake_at).toISOString()).toBe('2026-12-22T10:00:00.000Z');
  });

  it('refuses hours it cannot read', async () => {
    expect((await api('PUT', '/api/settings/limits', { callHours: { start: '9am' } })).status).toBe(400);
    expect((await api('PUT', '/api/settings/limits', { callHours: { days: [] } })).status).toBe(400);
  });
});

describe('waiting for a call that has already finished (F-438)', () => {
  const note = { id: 'after', type: 'log', config: { text: 'Call said {{steps.wait.output.event.summary}}' } };
  const wait = (config) => ({ id: 'wait', type: 'wait.event', config: { timeout: '2d', ...config } });
  const day = at('2026-12-22T11:00:00Z');
  const report = async (run, n) => {
    const step = (await getRun(db, run.id)).stepRuns.find((s) => s.step_id === 'call' && s.status === 'waiting');
    await db.query("DELETE FROM call_records WHERE provider = 'test'"); // the stand-in numbers its calls from 1 in every test
    const saved = await processCallEvent(db, {
      provider: 'test', providerCallId: `call-${n}`, runId: run.id, stepRunId: step.id, direction: 'outbound', status: 'completed',
      toNumber: '+447700900123', summary: `Sample summary ${n}`, transcript: [], actionItems: [], extracted: {}, triage: { urgency: 'normal', category: 'other', reasons: [] },
    });
    await handleCallStepWake(db, saved, { providers });
  };
  const step = async (run, id) => (await getRun(db, run.id)).stepRuns.find((s) => s.step_id === id);

  for (const [name, config] of [['Call completed', { kind: 'call.completed' }], ['nothing chosen', {}]]) {
    it(`moves on straight away (${name})`, async () => {
      const run = await begin(await oneShot([callStep, wait(config), note]), day);
      await report(run, 1);
      await tick(run, later(day, 60));
      expect(await step(run, 'wait')).toMatchObject({ status: 'succeeded', output: { which: 'event', event: { summary: 'Sample summary 1' } } });
      expect(await step(run, 'after')).toBeTruthy();
    });
  }

  it('frees a wait that is already stuck, and uses each call once', async () => {
    const run = await begin(await oneShot([callStep, wait({ kind: 'call.completed' }), { ...wait({ kind: 'call.completed' }), id: 'second' }]), day);
    await report(run, 1);
    await db.query("UPDATE recipe_step_runs SET status = 'waiting', waiting_for = $2, wake_at = $3 WHERE run_id = $1 AND step_id = 'wait'",
      [run.id, JSON.stringify({ eventKind: 'call.completed' }), later(day, 86400).toISOString()]);
    await tickScheduler(db, { providers, now: later(day, 60) });
    expect((await step(run, 'wait')).status).toBe('succeeded');
    await tick(run, later(day, 61));
    expect((await step(run, 'second')).status).toBe('waiting');
  });
});

it('lists the step a run is on so it can be skipped there, but not an approval (F-439)', async () => {
  const run = await begin(await oneShot([callStep, { id: 'after', type: 'log', config: { text: 'Done' } }]), at('2026-12-22T11:00:00Z'));
  const row = async () => (await api('GET', '/api/recipes/runs')).body.find((r) => r.id === run.id);
  const active = (await row()).active_step_run_id;
  expect(active).toBe(run.stepRuns[0].id);
  expect((await api('POST', `/api/runs/${run.id}/skip-step`, { stepRunId: active })).status).toBe(200);
  expect((await row()).current_step_id).toBe('after');
  await db.query("UPDATE recipe_step_runs SET status = 'waiting', waiting_for = '{\"approvalId\":\"a\"}' WHERE run_id = $1 AND step_id = 'after'", [run.id]);
  expect((await row()).active_step_run_id).toBe(null);
});

describe('run now (F-301)', () => {
  it('places one held call outside the hours, but never a do-not-call one', async () => {
    const run = await begin(await oneShot([callStep]), NIGHT);
    await runStepNow(db, run.id, run.stepRuns[0].id, { now: later(NIGHT, 60) });
    await tick(run, later(NIGHT, 60));
    expect(calls).toHaveLength(1);
    expect((await getRun(db, run.id)).auditEvents.map((e) => e.type)).toContain('step.run_now');
    await expect(runStepNow(db, run.id, run.stepRuns[0].id)).rejects.toThrow('not waiting');

    const blocked = await begin(await oneShot([callStep]), NIGHT);
    await db.query('UPDATE contacts SET do_not_call = true WHERE id = $1', [contact.id]);
    await runStepNow(db, blocked.id, blocked.stepRuns[0].id, { now: later(NIGHT, 60) });
    await tick(blocked, later(NIGHT, 60));
    await db.query('UPDATE contacts SET do_not_call = false WHERE id = $1', [contact.id]);
    expect(calls).toHaveLength(1);
    expect((await getRun(db, blocked.id)).status).toBe('failed');
  });
});

describe('re-run, retry and continue', () => {
  const note = (id) => ({ id, type: 'log', config: { text: `Note ${id}` } });

  it('runs a one shot again only when asked, and only once it has finished (F-298)', async () => {
    const recipe = await oneShot([note('a')]);
    const first = await startRun(db, recipe.id);
    await expect(startRun(db, recipe.id, { rerun: true })).rejects.toThrow('still running');
    await tick(first, new Date());
    await tick(first, later(new Date(), 21));
    await expect(startRun(db, recipe.id)).rejects.toThrow('already run');
    const both = await Promise.allSettled([startRun(db, recipe.id, { rerun: true }), startRun(db, recipe.id, { rerun: true })]);
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('retries a failed step and carries on (F-298)', async () => {
    const recipe = await oneShot([{ id: 'mail', type: 'email.send', config: { to: '{{contact.email}}', subject: 'Hello', body: 'Hello' } }, note('after')]);
    let run = await begin(recipe, NIGHT);
    expect(run).toMatchObject({ status: 'failed' });
    expect(run.stepRuns[0]).toMatchObject({ status: 'failed', error: 'Mail server said no.' });
    const key = run.stepRuns[0].idempotency_key;

    const send = providers.email.send;
    providers.email.send = async (mail) => ({ to: mail.to, messageId: 'm1', threadId: 't1' });
    run = await retryStep(db, run.id, run.stepRuns[0].id, { now: later(NIGHT, 60) });
    expect(run.stepRuns[0].idempotency_key).not.toBe(key);
    for (const s of [60, 81, 82, 103]) await tick(run, later(NIGHT, s));
    providers.email.send = send;
    run = await getRun(db, run.id);
    expect(run.status).toBe('completed');
    expect(run.stepRuns.map((s) => [s.step_id, s.status])).toEqual([['mail', 'succeeded'], ['after', 'succeeded']]);
    await expect(retryStep(db, run.id, run.stepRuns[0].id)).rejects.toThrow('Only a failed step');
  });

  it('retries one person of several without repeating the steps after it', async () => {
    const recipe = await createRecipe(db, { name: 'Two people', inputs: [{ key: 'people', type: 'contacts' }],
      steps: [{ id: 'mail', type: 'email.send', config: { forEach: '{{inputs.people}}', to: '{{contact.email}}', subject: 'Hi {{contact.name}}', body: 'Hello' } }, { id: 'after', type: 'notify', config: { title: 'Sent' } }] });
    const send = providers.email.send;
    const sent = [];
    providers.email.send = async (mail) => {
      if (mail.to === 'b@sample.example' && !sent.includes('ready')) return send();
      sent.push(mail.subject);
      return { to: mail.to, messageId: 'm', threadId: 't' };
    };
    let run = await startRun(db, recipe.id, { now: NIGHT, inputs: { people: [{ name: 'A', email: 'a@sample.example' }, { name: 'B', email: 'b@sample.example' }] } });
    for (const s of [0, 21, 42, 63]) await tick(run, later(NIGHT, s));
    run = await getRun(db, run.id);
    expect(run.status).toBe('completed');
    const failed = run.stepRuns.find((s) => s.status === 'failed');
    sent.push('ready');
    await retryStep(db, run.id, failed.id, { now: later(NIGHT, 100) });
    for (const s of [100, 121]) await tick(run, later(NIGHT, s));
    providers.email.send = send;
    run = await getRun(db, run.id);
    expect(sent).toEqual(['Hi A', 'ready', 'Hi B']);
    expect(run.status).toBe('completed');
    expect(run.stepRuns).toHaveLength(4);
    expect(run.stepRuns.every((s) => s.status === 'succeeded')).toBe(true);
  });

  it('continues a finished one shot through the steps added below (F-304)', async () => {
    const recipe = await oneShot([note('a')]);
    let run = await begin(recipe, NIGHT);
    expect(run.status).toBe('completed');
    await expect(continueRun(db, run.id)).rejects.toThrow('Add a step');
    await updateRecipe(db, recipe.id, { steps: [note('a'), { ...note('b'), config: { text: 'After {{steps.a.output.text}}' } }, note('c')] });
    await continueRun(db, run.id, { now: later(NIGHT, 60) });
    await expect(continueRun(db, run.id)).rejects.toThrow('running');
    for (const s of [60, 81, 82, 103]) await tick(run, later(NIGHT, s));
    run = await getRun(db, run.id);
    expect(run.status).toBe('completed');
    expect(run.recipe_version).toBe(2);
    expect(run.stepRuns.map((s) => s.step_id)).toEqual(['a', 'b', 'c']);
    expect(run.stepRuns[1].resolved_config.text).toBe('After Note a');
  });

  it('lists an ordinary recipe launched as a one shot on the One Shots page (F-300)', async () => {
    const recipe = await createRecipe(db, { name: 'Launched once', steps: [note('a')] });
    expect((await listRecipes(db, { isOneShot: true })).map((r) => r.id)).not.toContain(recipe.id);
    const run = await startRun(db, recipe.id, { oneShot: true, recordType: 'contact', recordId: contact.id });
    const listed = (await listRecipes(db, { isOneShot: true })).find((r) => r.id === recipe.id);
    expect(listed.last_run.id).toBe(run.id);
  });
});

describe('Today notices (F-302)', () => {
  it('blocks an archived contact before enrolment and at dispatch, then permits a new run after restore', async () => {
    const recipe = await oneShot([{id:'tell', type:'notify', config:{where:'today', asPriority:true, title:'Review quote'}}]);
    const pending=await startRun(db,recipe.id,{now:NIGHT});
    await tick(pending,NIGHT);
    const url='/api/contacts/'+contact.id;
    await api('DELETE',url+'?archive=true');
    try {
      await expect(startRun(db,recipe.id,{now:NIGHT})).rejects.toThrow(/archived contact/);
      await tick(pending,later(NIGHT,21));
      expect((await listTodayNotices(db)).some(n=>n.run_id===pending.id)).toBe(false);
    } finally {
      await api('POST',url+'/restore');
    }
    const fresh=await begin(await oneShot(recipe.steps),NIGHT);
    const priority=(await listTodayNotices(db)).find(n=>n.run_id===fresh.id);
    expect(priority?.as_priority).toBe(true);
    const today=await api('GET','/api/today?view=focus');
    expect(today.body.notices.find(n=>n.id===priority.id)?.as_priority).toBe(true);
    await dismissTodayNotice(db,priority.id);
  });

  it('puts one notice on Today until the owner clears it, and none for a dry run', async () => {
    const recipe = await oneShot([{ id: 'tell', type: 'notify', config: { where: 'today', title: 'Ring {{contact.name}}', message: 'Quote is in' } }]);
    await startRun(db, recipe.id, { dryRun: true }).then((r) => tickScheduler(db, { onlyRunId: r.id, checkCronTriggers: false }));
    expect(await listTodayNotices(db)).toHaveLength(0);
    const run = await begin(recipe, NIGHT);
    const [notice, ...rest] = (await api('GET', '/api/today-notices')).body;
    expect(rest).toHaveLength(0);
    expect(notice).toMatchObject({ title: 'Ring Sample Roofer', message: 'Quote is in', run_id: run.id, recipe_name: 'Sample one shot' });
    await dismissTodayNotice(db, notice.id);
    expect(await listTodayNotices(db)).toHaveLength(0);
  });
});

describe('refining a call brief (F-308)', () => {
  const ai = { url: 'http://ai.test', model: 'sample' };
  const reply = (brief) => async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ brief }) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });

  it('returns a fuller brief and refuses one that loses a tag', async () => {
    const brief = 'Ask {{contact.name}} for a date';
    expect(await refineCallBrief(db, { brief }, { askAi: ai, fetchImpl: reply('Goal: get a date from {{contact.name}}.') })).toEqual({ brief: 'Goal: get a date from {{contact.name}}.' });
    await expect(refineCallBrief(db, { brief }, { askAi: ai, fetchImpl: reply('Goal: get a date.') })).rejects.toThrow('tags');
    await expect(refineCallBrief(db, { brief: ' ' }, { askAi: ai })).rejects.toThrow('Write what the call is for');
    await expect(refineCallBrief(db, { brief }, {})).rejects.toThrow('Choose an AI agent');
  });
});
