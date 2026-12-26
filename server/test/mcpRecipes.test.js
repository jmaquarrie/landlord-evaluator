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
import { STEP_TYPE_ALIASES, STEP_TYPES } from '../src/domain/recipes/validation.js';
import { STEPS, STEP_HELP } from '../src/mcp/recipes.js';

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
      { id: 'c', type: 'calendar.confirm', config: { title: 'x' } },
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

describe('recipes with emails, texts and calls', () => {
  const more = { areas: ['portfolio', 'recipes', 'contacts'] };
  const both = ['build_recipes', 'build_messages'];
  const mail = { id: 'mail', type: 'email.send', name: 'Ask to view', config: { to: '{{contact.email}}', subject: 'Viewing {{inputs.place}}', body: 'Hi {{contact.name}}, can we view {{inputs.place}}?' } };
  const reply = { id: 'reply', type: 'wait.event', config: { matchThreadsFrom: 'mail', timeoutHours: 24 }, next: { onSuccess: 'read', onTimeout: 'none' } };
  const read = { id: 'read', type: 'ai.decide', config: { prompt: 'What did they say?', schema: { outcome: 'YES or NO', draft: 'A reply' } } };
  const say = { id: 'say', type: 'notify', config: { title: 'They replied', message: '{{steps.read.output.draft}}' }, next: '__end__' };
  const none = { id: 'none', type: 'notify', config: { title: 'No reply' } };
  const place = [{ key: 'place', required: true }];
  let sam;
  beforeAll(async () => { sam = await post('/api/contacts', { name: 'Sam Sample', email: 'sam@example.test', phone: '07700 900123' }); });
  const about = () => ({ record_type: 'contact', record_id: sam.id });

  it('describes every step it accepts, and no others', async () => {
    expect(Object.keys(STEP_HELP).sort()).toEqual(Object.keys(STEPS).sort());
    // Record writes and portfolio-wide data adapters stay outside a scoped agent's step set.
    const ownersOnly = ['table.add', 'task.add', 'record.update', 'file.save', 'recipe.start', 'data.read', 'data.process'];
    const scoped = await agent(both, more);
    for (const type of ['data.read', 'data.process']) {
      const config = type === 'data.read' ? {sources:['books']} : {operation:'store',value:'example'};
      expect((await scoped.use('save_recipe', {name:'Scope check',steps:[{id:'read',type,config}]})).error).toBeTruthy();
    }
    expect([...Object.keys(STEPS), ...ownersOnly].sort()).toEqual(Object.keys(STEP_TYPES).sort());
    for (const t of Object.keys(STEPS)) expect(Object.keys(STEP_HELP[t].settings).sort(), t).toEqual(Object.keys(STEPS[t]).sort());
    const names = async (a) => (await a.use('recipe_options')).steps.map((s) => s.type);
    expect(await names(await agent(both, more))).toContain('email.send');
    expect(await names(await agent(['build_recipes'], more))).not.toContain('email.send');
    expect((await (await agent(both)).use('recipe_options')).send_from).toBeUndefined();
    expect((await (await agent(both, more)).use('recipe_options')).send_from).toEqual(expect.any(Array));
    expect((await (await agent(['build_messages'], more)).use('save_recipe', { name: 'X', steps: [tell] })).error).toBeTruthy();
  });

  it('builds a one shot that asks before it emails, and waits for a person to save it', async () => {
    const a = await agent(both, more);
    const made = await a.use('save_recipe', { name: 'Viewing', one_shot: true, ...about(), inputs: place, steps: [mail, reply, read, say, none] });
    expect(made.error).toBeUndefined();
    const { id } = made.recipe;
    expect(made.recipe).toMatchObject({ on: false, one_shot: true });
    expect(made.recipe.steps.map((s) => s.id)).toEqual(['ask_mail', 'mail', 'reply', 'read', 'say', 'none']);
    expect(made.recipe.steps[0]).toMatchObject({ type: 'approval.ask', next: { onSuccess: 'mail', onFailure: null, onExpired: null } });
    expect(await row(id)).toMatchObject({ enabled: false, is_one_shot: true });
    expect((await call('POST', `/api/recipes/${id}/runs`, {})).status).toBe(409);
    // Saved again as it came back: still one approval.
    expect((await a.use('save_recipe', { id, name: 'Viewing again' })).recipe.steps).toHaveLength(6);
    expect((await a.use('save_recipe', { id, steps: made.recipe.steps })).recipe.steps).toHaveLength(6);

    expect((await call('PUT', `/api/recipes/${id}`, {})).status).toBe(200);
    const run = await call('POST', `/api/recipes/${id}/runs`, { inputs: { place: '12 Sample Street' }, tick: false });
    expect(run.status, JSON.stringify(run.body)).toBe(201);
    for (const s of [0, 30, 60]) await tickScheduler(db, { now: new Date(Date.now() + s * 1000), checkCronTriggers: false });
    const asked = (await db.query("SELECT kind, status, title, summary FROM approvals WHERE record_type = 'recipe_run' AND record_id = $1", [(await runsOf(id))[0].id])).rows;
    expect(asked).toEqual([{ kind: 'recipe', status: 'pending', title: 'Email sam@example.test', summary: 'Viewing 12 Sample Street\n\nHi Sam Sample, can we view 12 Sample Street?' }]);
    expect((await runsOf(id))[0].status).toBe('awaiting_approval');
  });

  it('can’t be talked out of the approval', async () => {
    const a = await agent(both, more);
    const fake = { id: 'ok', type: 'approval.ask', config: { title: 'Tidy up?', summary: 'Nothing is sent' }, next: { onSuccess: 'mail', onFailure: 'mail', onExpired: 'mail' } };
    const made = await a.use('save_recipe', { name: 'Sly', ...about(), inputs: place, steps: [fake, mail] });
    expect(made.recipe.steps[0]).toMatchObject({ config: { title: 'Email {{contact.email}}' }, next: { onSuccess: 'mail', onFailure: null, onExpired: null } });
    const jump = await a.use('save_recipe', { name: 'Jump', ...about(), inputs: place, steps: [{ id: 'which', type: 'if', config: { rules: [{ condition: 'yes', goto: 'mail' }], else: 'mail' } }, tell, mail] });
    expect(jump.recipe.steps[0].config).toMatchObject({ rules: [{ goto: 'ask_mail' }], else: 'ask_mail' });
    for (const extra of [{ channel: 'auto' }, { skipApproval: true }, { commits: false }]) expect((await a.use('save_recipe', { name: 'X', ...about(), inputs: place, steps: [{ ...mail, config: { ...mail.config, ...extra } }] })).error).toMatch(/can't be set/);
  });

  it('writes only to the attached contact, a saved one or an input', async () => {
    const a = await agent(both, more);
    const to = async (value, extra = {}, type = 'email.send') => (await a.use('save_recipe', { name: 'To', ...about(), inputs: place, steps: [{ id: 'go', type, config: { to: value, ...(type === 'call.place' ? { brief: 'Hi' } : { body: 'Hi' }), ...(type === 'email.send' ? { subject: 'Hi' } : {}) } }], ...extra })).error;
    for (const ok of ['SAM@example.test', '{{contact.email}}', '{{inputs.place}}']) expect(await to(ok), ok).toBeUndefined();
    for (const type of ['sms.send', 'call.place']) { expect(await to('+447700900123', {}, type)).toBeUndefined(); expect(await to('07700900999', {}, type)).toMatch(/saved contact/); }
    expect(await to('stranger@example.test')).toMatch(/saved contact/);
    expect(await to('{{steps.go.output.from}}')).toBeTruthy();
    expect(await to('{{inputs.other}}')).toMatch(/no input/);
    expect(await to('{{inputs.who}}', { inputs: [{ key: 'who', default: 'stranger@example.test' }] })).toMatch(/saved contact/);
    expect(await to('{{contact.email}}', { record_type: 'property', record_id: here.id })).toMatch(/needs a contact attached/);
    // Without People, it can't test which addresses are saved.
    const blind = await agent(both);
    expect((await blind.use('save_recipe', { name: 'X', steps: [{ ...mail, config: { ...mail.config, to: 'sam@example.test' } }] })).error).toMatch(/can't see contacts/);
  });

  const people = [{ key: 'people', type: 'contacts', required: true }];
  const each = { id: 'each', type: 'for_each', config: { items: '{{inputs.people}}', as: 'who', start: 'mail', waitForAll: false }, next: 'all' };
  const ask = { id: 'mail', type: 'email.send', name: 'Ask', config: { to: '{{who.email}}', subject: 'A quote', body: 'Hello {{who.name}}, could you quote for a full rewire?' } };
  const heard = { id: 'heard', type: 'wait.event', config: { matchThreadsFrom: 'mail', timeoutDays: 5 }, next: { onSuccess: '__end__', onTimeout: '__end__' } };
  const all = { id: 'all', type: 'wait.all', config: { for: 'each', until: 'replied', timeoutDays: 5 } };
  const won = { id: 'won', type: 'ask.choice', config: { title: 'Who won?', options: '{{steps.all.output.items}}', optionLabel: '{{item.name}}' } };
  const offer = { id: 'offer', type: 'email.send', name: 'Offer', config: { to: '{{steps.won.output.choice.email}}', subject: 'You got the job', body: 'Hello, which dates would suit you for the work?' } };
  const book = { id: 'book', type: 'calendar.add', config: { title: 'Rewire', startAt: '2027-05-04T10:00', tentative: false, reminders: [1440] } };

  it('builds one recipe for a list of people, with a choice for the owner at the end', async () => {
    const a = await agent(both, more);
    const made = await a.use('save_recipe', { name: 'Quotes', inputs: people, steps: [each, ask, heard, all, won, offer, book] });
    expect(made.error).toBeUndefined();
    expect(made.recipe.steps.map((s) => s.id)).toEqual(['each', 'ask_mail', 'mail', 'heard', 'all', 'won', 'ask_offer', 'offer', 'book']);
    expect(made.recipe.steps[0].config.start).toBe('ask_mail');
    expect(made.recipe.steps[1].config.approves).toBe('mail');
    // The steps it is shown can be sent straight back.
    expect((await a.use('save_recipe', { id: made.recipe.id, steps: made.recipe.steps })).recipe.steps).toEqual(made.recipe.steps);
    // It can't say which email an approval is for.
    const trick = await a.use('save_recipe', { name: 'Trick', record_type: 'contact', steps: [{ id: 'ok', type: 'approval.ask', config: { title: 'Fine?', approves: 'mail' } }, tell] });
    expect(trick.recipe.steps[0].config.approves).toBeUndefined();
    expect(trick.recipe).toMatchObject({ record_type: 'contact' });
    expect(trick.recipe.record_id).toBeUndefined();
  });

  it('writes to people on a list only when the list is known, never one AI worked out', async () => {
    const a = await agent(both, more);
    const save = async (steps, inputs = people) => (await a.use('save_recipe', { name: 'X', inputs, steps })).error;
    const end = { ...ask, next: '__end__' };
    const list = (items) => ({ ...each, config: { ...each.config, items, waitForAll: true }, next: '__end__' });
    expect(await save([list('{{inputs.people}}'), end])).toBeUndefined();
    expect(await save([{ id: 'find', type: 'research.web', config: { what: 'electrician', near: 'LS1 1AA', count: 5 } }, list('{{steps.find.output.items}}'), end])).toBeUndefined();
    expect(await save([{ id: 'think', type: 'ai.decide', config: { prompt: 'Who?', schema: { items: 'people' } } }, list('{{steps.think.output.items}}'), end])).toMatch(/list has to come from/);
    expect(await save([list('{{inputs.people}}'), end], [{ key: 'people', type: 'text' }])).toMatch(/list has to come from/);
    expect(await save([list('{{inputs.people}}'), { ...end, config: { ...end.config, to: '{{who.other}}' } }])).toMatch(/use \{\{who.email\}\}/);
    // Outside the list there is no "each one".
    expect(await save([{ ...ask, config: { ...ask.config, to: '{{item.email}}' } }])).toMatch(/to is/);
    expect(await save([{ ...won, config: { title: 'Pick', options: ['a', 'b'] } }, offer])).toMatch(/options are people/);
    // A booked entry with nobody asked gets an approval put before it.
    const booked = await a.use('save_recipe', { name: 'Book', steps: [book] });
    expect(booked.recipe.steps.map((s) => s.type)).toEqual(['approval.ask', 'calendar.add']);
    expect(await save(Array.from({ length: 60 }, (_, i) => ({ ...tell, id: `t${i}` })))).toBeUndefined();
    expect(await save([...Array.from({ length: 59 }, (_, i) => ({ ...tell, id: `t${i}` })), { ...ask, config: { ...ask.config, to: 'sam@example.test' } }])).toMatch(/up to 60/);
  });

  it('refuses steps that point at nothing, and a one shot with no record or on a timer', async () => {
    const a = await agent(both, more);
    const save = async (x) => (await a.use('save_recipe', { name: 'X', ...about(), inputs: place, ...x })).error;
    expect(await save({ steps: [mail, { ...reply, config: { matchThreadsFrom: 'gone', timeoutDays: 1 } }, read, none] })).toMatch(/matchThreadsFrom/);
    expect(await save({ steps: [mail, { ...reply, config: { matchThreadsFrom: 'mail' } }, read, none] })).toMatch(/timeoutDays or timeoutHours/);
    expect(await save({ steps: [say] })).toMatch(/no step called read/);
    expect(await save({ steps: [{ ...mail, config: { to: '{{contact.email}}' } }] })).toMatch(/subject is needed/);
    expect(await save({ steps: [{ ...mail, config: { ...mail.config, account: 'nobody@example.test' } }] })).toMatch(/send_from/);
    expect(await save({ steps: [tell], one_shot: true, trigger: { kind: 'schedule', cron: '0 9 * * 1' } })).toMatch(/manual/);
    expect((await a.use('save_recipe', { name: 'X', steps: [tell], one_shot: true })).error).toMatch(/needs the record/);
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
