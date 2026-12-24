import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { buildMcpGateway } from '../src/mcp/gateway.js';
import { createRecipe, startRun, tickScheduler, updateRecipe } from '../src/domain/recipes/engine.js';
import { STEP_TYPE_ALIASES } from '../src/domain/recipes/validation.js';

const AUTOMATION = 'automation-token-for-tests';
const PASSWORD = 'long-enough-password';
let db, app, gateway, url, owner, mine, theirs, here, there;
const agents = [];
const call = async (method, path, payload, as = owner) => {
  const r = await app.inject({ method, url: path, payload, headers: { authorization: `Bearer ${as}` } });
  return { status: r.statusCode, body: r.json() };
};
const post = async (path, body) => { const r = await call('POST', path, body); expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); return r.body; };
async function agent(edits, more = {}) {
  const k = await post('/api/mcp/keys', { name: 'Builder', areas: ['portfolio', 'recipes'], entity_ids: [mine.id], days: 30, password: PASSWORD, edits, ...more });
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${k.key}` } } }));
  agents.push(client);
  return {
    tools: async () => (await client.listTools()).tools.map((t) => t.name),
    use: async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); const t = r.content[0].text; if (!r.isError) return JSON.parse(t); return { error: t }; },
  };
}
const row = async (id) => (await db.query('SELECT * FROM recipes WHERE id = $1', [id])).rows[0];
const runsOf = async (id) => (await db.query('SELECT * FROM recipe_runs WHERE recipe_id = $1', [id])).rows;
const tell = { id: 'tell', type: 'notify', name: 'Tell me', config: { title: 'Check the boiler', message: 'Suggested wording' } };

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(join(tmpdir(), 'nectar-mcp-')), apiToken: AUTOMATION, agent: { env: {}, notify: null } });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Sample Owner', password: PASSWORD }, AUTOMATION)).body.token;
  mine = await post('/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company' });
  theirs = await post('/api/entities', { name: 'Private Holding Ltd', kind: 'ltd_company' });
  here = await post('/api/properties', { name: '12 Sample Street', entity_id: mine.id });
  there = await post('/api/properties', { name: '99 Hidden Road', entity_id: theirs.id });
  gateway = buildMcpGateway({ db, logs: app.logs, publicUrl: 'https://mcp.example.org/mcp' });
  await gateway.listen({ host: '127.0.0.1', port: 0 });
  url = `http://127.0.0.1:${gateway.server.address().port}/mcp`;
  await call('PUT', '/api/mcp', { enabled: true });
});
afterAll(async () => { for (const c of agents) await c.close(); await gateway?.close(); await app?.close(); });

describe('building recipes', () => {
  it('needs its own choice on the key', async () => {
    const a = await agent([]);
    expect(await a.tools()).not.toEqual(expect.arrayContaining(['save_recipe']));
    expect((await a.use('save_recipe', { name: 'X', steps: [tell] })).error).toBeTruthy();
    expect(await (await agent(['build_recipes'])).tools()).toEqual(expect.arrayContaining(['save_recipe', 'list_built_recipes']));
    expect(await (await agent(['skip_steps'])).tools()).not.toContain('save_recipe');
    const none = await call('POST', '/api/mcp/keys', { name: 'X', areas: ['portfolio'], entity_ids: [mine.id], days: 30, password: PASSWORD, edits: ['build_recipes'] });
    expect(none.status).toBe(400);
  });

  it('saves one switched off, and lets the same key change it', async () => {
    const a = await agent(['build_recipes']);
    const made = await a.use('save_recipe', { name: 'Boiler check', record_type: 'property', record_id: here.id, trigger: { kind: 'schedule', cron: '* * * * *' }, inputs: [{ key: 'job' }], steps: [
      { id: 'find', type: 'research.find', config: { trade: 'plumber', count: 2 } },
      { id: 'hold', type: 'calendar.add', config: { title: 'Visit' } },
      { id: 'which', type: 'if', config: { rules: [{ condition: 'a plumber was found', goto: 'ask' }], else: '__end__' } },
      { id: 'ask', type: 'approval.ask', config: { title: 'Go ahead?' }, next: { onSuccess: 'tell', onFailure: null } }, tell] });
    expect(made.error).toBeUndefined();
    expect(made.recipe).toMatchObject({ on: false, name: 'Boiler check', record_id: here.id });
    expect(await row(made.recipe.id)).toMatchObject({ enabled: false, created_by: 'agent: Builder', limits: { mayCommit: false } });
    const changed = await a.use('save_recipe', { id: made.recipe.id, name: 'Boiler visit' });
    expect(changed.recipe).toMatchObject({ name: 'Boiler visit', on: false });
    expect(changed.recipe.steps).toHaveLength(5);
    expect((await a.use('list_built_recipes')).records.map((r) => r.id)).toEqual([made.recipe.id]);
    const other = await agent(['build_recipes'], { name: 'Other' });
    expect((await other.use('list_built_recipes')).records).toEqual([]);
    expect((await other.use('save_recipe', { id: made.recipe.id, name: 'Mine' })).error).toMatch(/No recipe/);
  });

  it('refuses every kind of message or call, and anything not listed', async () => {
    const a = await agent(['build_recipes']);
    const count = async () => (await db.query('SELECT count(*)::int AS n FROM recipes')).rows[0].n;
    const before = await count();
    const messages = ['email.send', 'sms.send', 'call.place', ...Object.keys(STEP_TYPE_ALIASES).filter((k) => ['email.send', 'sms.send', 'call.place'].includes(STEP_TYPE_ALIASES[k]))];
    for (const type of messages) expect((await a.use('save_recipe', { name: 'X', steps: [tell, { id: 'go', type, config: { to: 'sam@example.test', subject: 'Hi', body: 'Hi' } }] })).error, type).toMatch(/can't email, text or call/);
    const bad = [
      { ...tell, forEach: '{{steps.find.output.items}}' }, { ...tell, type: 'constructor' }, { ...tell, type: ['email.send'] },
      { id: 'i', type: 'if', config: { rules: [{ condition: 'yes', action: 'draft_reply_to_drafts', goto: 'tell' }] } },
      { id: 'd', type: 'ai.decide', config: { prompt: 'x', rules: [{ condition: 'yes', action: 'notify_owner' }] } },
      { id: 'c', type: 'calendar.add', config: { title: 'x', tentative: false } }, { id: 'c', type: 'calendar.confirm', config: { title: 'x' } },
      { id: 'l', type: 'log', config: { text: 'x', propertyId: there.id } }, { id: 'w', type: 'wait.event', config: { timeoutDays: 1 } },
      { ...tell, next: 'nowhere' },
    ];
    for (const s of bad) expect((await a.use('save_recipe', { name: 'X', steps: [s, { ...tell, id: 'tell2' }] })).error, JSON.stringify(s)).toBeTruthy();
    for (const more of [{ enabled: true }, { limits: { mayCommit: true } }]) {
      const r = await a.use('save_recipe', { name: 'Extra', steps: [tell], ...more });
      if (!r.error) { expect(await row(r.recipe.id)).toMatchObject({ enabled: false, limits: { mayCommit: false } }); await db.query('DELETE FROM recipes WHERE id = $1', [r.recipe.id]); }
    }
    expect((await a.use('save_recipe', { name: 'X', steps: [tell], record_type: 'property', record_id: there.id })).error).toMatch(/no record/);
    expect((await a.use('save_recipe', { name: 'X', steps: [tell], record_type: 'contact', record_id: 'x' })).error).toMatch(/can't see/);
    expect((await a.use('save_recipe', { name: 'X', steps: [tell], inputs: [{ key: 'recordId', default: there.id }] })).error).toBeTruthy();
    expect((await a.use('save_recipe', { name: 'X', steps: [tell], trigger: { kind: 'inboundCall' } })).error).toBeTruthy();
    expect(await count()).toBe(before);
  });

  it('can’t run by timer, automation or database until a person saves it, and is then theirs', async () => {
    const a = await agent(['build_recipes']);
    const { recipe: { id } } = await a.use('save_recipe', { name: 'Every minute', trigger: { kind: 'schedule', cron: '* * * * *' }, steps: [tell] });
    await tickScheduler(db, {});
    expect((await call('POST', `/api/recipes/${id}/runs`, {}, AUTOMATION)).status).toBe(409);
    expect((await call('POST', `/api/recipes/${id}/runs`, {})).status).toBe(409);
    for (const m of ['PUT', 'PATCH']) expect((await call(m, `/api/recipes/${id}`, { enabled: true }, AUTOMATION)).status).toBe(403);
    await expect(db.query('UPDATE recipes SET enabled = true WHERE id = $1', [id])).rejects.toThrow(/agent_recipes_stay_off/);
    expect(await runsOf(id)).toEqual([]);

    // The owner's assistant can add an email step while it is off. The agent can't then save over it with that step in.
    await updateRecipe(db, id, { steps: [{ id: 'mail', type: 'email.send', name: 'Email', config: { to: 'sam@example.test', subject: 'Hi', body: 'Hi' } }] });
    expect((await a.use('save_recipe', { id, name: 'Renamed' })).error).toMatch(/can't email/);
    expect((await a.use('save_recipe', { id, steps: [tell] })).recipe.steps).toHaveLength(1);

    const on = await call('PUT', `/api/recipes/${id}`, { enabled: true });
    expect(on.body).toMatchObject({ enabled: true, agent_key_id: null });
    expect((await a.use('save_recipe', { id, name: 'Back to me' })).error).toMatch(/No recipe/);
    expect((await a.use('list_built_recipes')).records.map((r) => r.id)).not.toContain(id);
    expect((await call('POST', `/api/recipes/${id}/runs`, { tick: false })).status).toBe(201);
    await call('PUT', `/api/recipes/${id}`, { enabled: false });
  });
});

describe('skipping steps', () => {
  const wait = { id: 'wait', type: 'wait.duration', name: 'Wait', config: { days: 3 } };
  const mail = { id: 'mail', type: 'email.send', name: 'Chase', config: { to: 'sam@example.test', subject: 'Hi', body: 'Hi' } };
  const ask = { id: 'ask', type: 'approval.ask', name: 'Ask', config: { title: 'OK?' }, next: { onSuccess: 'mail', onFailure: null } };
  const begin = async (steps, property = here) => {
    const r = await createRecipe(db, { name: 'Chaser', enabled: false, steps });
    const run = await startRun(db, r.id, { propertyId: property.id });
    return { run_id: run.id, step_run_id: (await db.query('SELECT id FROM recipe_step_runs WHERE run_id = $1', [run.id])).rows[0].id };
  };
  const steps = async (x) => (await db.query('SELECT step_id, status FROM recipe_step_runs WHERE run_id = $1 ORDER BY created_at', [x.run_id])).rows.map((s) => `${s.step_id} ${s.status}`);

  it('moves a waiting run on, and says who did it', async () => {
    const a = await agent(['skip_steps']);
    const x = await begin([wait, tell]);
    const seen = await a.use('get_recipe_run', { id: x.run_id });
    expect(seen.steps[0].step_run_id).toBe(x.step_run_id);
    const after = await a.use('skip_recipe_step', x);
    expect(after.steps.map((s) => `${s.step} ${s.status}`).sort()).toEqual(['tell pending', 'wait skipped']);
    expect(after.log.at(-1)).toMatchObject({ event: 'step.skipped', by: 'outside agent' });
    expect((await a.use('skip_recipe_step', x)).error).toMatch(/already skipped/);
    // An approval on the way still has to be answered by a person.
    const y = await begin([wait, ask, mail]);
    expect((await a.use('skip_recipe_step', y)).error).toBeUndefined();
    expect((await steps(y)).sort()).toEqual(['ask pending', 'wait skipped']);
  });

  it('never leads to a message nobody was asked about, or answers an approval', async () => {
    const a = await agent(['skip_steps']);
    const sms = { id: 'sms', type: 'sms.send', name: 'Text', config: { to: '07700900123', body: 'Hi' } };
    const ring = { id: 'ring', type: 'call.place', name: 'Ring', config: { to: '07700900123', goal: 'Hi' } };
    for (const list of [[wait, mail], [wait, sms], [wait, ring], [wait, tell, mail], [wait, { id: 'if', type: 'if', config: { rules: [{ condition: 'x', goto: 'mail' }], else: '__end__' } }, mail]]) {
      const x = await begin(list);
      expect((await a.use('skip_recipe_step', x)).error).toMatch(/nobody asked/);
      expect(await steps(x)).toEqual(['wait pending']);
    }
    expect((await a.use('skip_recipe_step', await begin([ask, mail]))).error).toMatch(/waiting for a person/);
    // A message not sent yet can be skipped. One already handed over can't.
    const m = await begin([mail, tell]);
    await db.query("UPDATE recipe_step_runs SET defer_reason = 'delivery' WHERE id = $1", [m.step_run_id]);
    expect((await a.use('skip_recipe_step', m)).error).toMatch(/handed over/);
    expect((await a.use('skip_recipe_step', await begin([mail, tell]))).error).toBeUndefined();
  });

  it('only for runs the key can see, that are under way, with the choice ticked', async () => {
    const a = await agent(['skip_steps']);
    expect((await a.use('skip_recipe_step', await begin([wait, tell], there))).error).toMatch(/No recipe run/);
    const x = await begin([wait, tell]);
    const y = await begin([wait, tell]);
    expect((await a.use('skip_recipe_step', { run_id: x.run_id, step_run_id: y.step_run_id })).error).toMatch(/No step/);
    await db.query("UPDATE recipe_step_runs SET lease_until = now() + interval '1 minute' WHERE id = $1", [x.step_run_id]);
    expect((await a.use('skip_recipe_step', x)).error).toMatch(/running now/);
    for (const status of ['paused', 'cancelled', 'completed']) {
      await db.query('UPDATE recipe_runs SET status = $2 WHERE id = $1', [y.run_id, status]);
      expect((await a.use('skip_recipe_step', y)).error).toMatch(new RegExp(status));
    }
    expect(await (await agent(['build_recipes'])).tools()).not.toContain('skip_recipe_step');
    expect(await (await agent(['build_recipes', 'skip_steps'])).tools()).not.toEqual(expect.arrayContaining([expect.stringMatching(/start|run_now|approve|resume/)]));
  });
});
