// Ringing again when nobody answers, before the recipe carries on.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { decide } from '../src/domain/approvals.js';
import { approvalText } from '../src/domain/recipes/askFirst.js';
import { createRecipe, getRun, handleCallStepWake, startRun, tickScheduler } from '../src/domain/recipes/engine.js';
import { setting } from '../src/domain/settings.js';

let db;
const saveSetting = (_db, key, value) => db.query("INSERT INTO settings (key, effective_from, value) VALUES ($1, current_date, $2) ON CONFLICT (key, effective_from) DO UPDATE SET value = excluded.value", [key, JSON.stringify(value)]);
let clock;
const placed = [];
const providers = { dryRun: false, ownerName: 'Sample Owner', notify: { push: async () => ({}) },
  calls: { placeCall: async (c) => { placed.push(c); return { provider: 'vapi', providerCallId: `call-${placed.length}` }; } } };
const tick = async (minutes = 1) => { clock = new Date(clock.getTime() + minutes * 60000); await tickScheduler(db, { providers, now: clock }); };
const ends = async (status) => {
  const { rows: [c] } = await db.query('UPDATE call_records SET status = $2, summary = $2 WHERE provider_call_id = $1 RETURNING *', [`call-${placed.length}`, status]);
  return handleCallStepWake(db, c, { providers, now: clock });
};
const start = async (config, at = '2027-01-05T09:30:00Z') => {
  clock = new Date(at);
  placed.length = 0;
  await db.query('DELETE FROM call_records');
  const recipe = await createRecipe(db, { name: 'Ring', inputs: [{ key: 'phone', type: 'text' }], steps: [{ id: 'call', type: 'call.place', config: { to: '{{inputs.phone}}', brief: 'Hello', ...config } }] });
  const run = await startRun(db, recipe.id, { inputs: { phone: '+441632960001' }, now: clock });
  await tick(); await tick();
  // One yes covers every try. Nothing rings before it.
  expect(placed).toHaveLength(0);
  const { rows: [ask] } = await db.query("SELECT id FROM approvals WHERE status = 'pending' AND payload->>'runId' = $1", [run.id]);
  await decide(db, ask.id, { decision: 'approve' }, { actor: 'owner', place: 'app' });
  await tick();
  return run;
};
const callStep = async (run) => (await getRun(db, run.id)).stepRuns[0];

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  await saveSetting(db, 'recipe_limits', { ...(await setting(db, 'recipe_limits')), maxAttemptsPerContactPerDay: 3 }, 'test');
});
afterAll(() => db.close());

describe('ringing again', () => {
  it('waits four hours, rings afresh, and gives up after the tries allowed', async () => {
    const run = await start({ retries: 1 });
    expect(await ends('no_answer')).toMatchObject({ retrying: true });
    expect(await callStep(run)).toMatchObject({ status: 'pending', defer_reason: 'call_retry', error: 'No answer. Ringing again, try 2 of 2.' });
    await tick(230);
    expect(placed).toHaveLength(1);
    await tick(15);
    expect(placed).toHaveLength(2);
    expect(placed[1].idempotencyKey).not.toBe(placed[0].idempotencyKey);
    expect(await ends('busy')).toMatchObject({ woken: true });
    expect((await callStep(run)).output.status).toBe('busy');
    expect((await getRun(db, run.id)).status).toBe('completed');
  });

  it('stops as soon as someone answers, and does not ring again unless asked to', async () => {
    let run = await start({ retries: 3 });
    await ends('voicemail');
    await tick(245);
    await ends('completed');
    expect((await getRun(db, run.id)).status).toBe('completed');
    expect(placed).toHaveLength(2);
    run = await start({});
    await ends('no_answer');
    expect((await getRun(db, run.id)).status).toBe('completed');
    run = await start({ retries: 3 });
    await ends('failed');
    expect(await callStep(run)).toMatchObject({ status: 'succeeded', output: { status: 'failed' } });
  });

  it('uses the gap in Settings or its own, inside call hours, and carries on tomorrow past a daily limit', async () => {
    const limits = await setting(db, 'recipe_limits');
    await saveSetting(db, 'recipe_limits', { ...limits, callRetryHours: 2, maxAttemptsPerContactPerDay: 1 }, 'test');
    const run = await start({ retries: 2 });
    await ends('no_answer');
    expect(new Date((await callStep(run)).wake_at).getTime() - clock.getTime()).toBe(2 * 3600000);
    await tick(125);
    expect(placed).toHaveLength(1);
    expect((await callStep(run)).error).toContain('tomorrow');
    clock = new Date('2027-01-06T00:06:00Z'); await tick();
    expect(await callStep(run)).toMatchObject({ status: 'pending', defer_reason: 'call_hours' });
    clock = new Date('2027-01-06T10:00:00Z'); await tick();
    expect(placed).toHaveLength(2);
    const own = await start({ retries: 1, retryHours: 1 });
    await ends('no_answer');
    expect(new Date((await callStep(own)).wake_at).getTime() - clock.getTime()).toBe(3600000);
  });

  it('says so in the approval', () => {
    const say = (config) => approvalText({ type: 'call.place', config: { to: 'x', brief: 'Hello', ...config } }).summary;
    expect(say({})).toBe('Hello');
    expect(say({ retries: 2, retryHours: 4 })).toBe('Hello\n\nIf nobody answers, it rings up to 2 more times, 4 hours apart.');
  });
});
