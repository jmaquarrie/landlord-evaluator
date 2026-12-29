// Data tables: by hand, and the owner's example of quotes read into a table as they come in, then emailed.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { createRecipe, getRun, handleInboundEvent, resolveNextStepId, startRun, tickScheduler } from '../src/domain/recipes/engine.js';
import { createLlmProvider } from '../src/domain/recipes/providers.js';

let db, app, dir, token;
const sent = [];
const read = [];
let answer = () => null;
const providers = {
  dryRun: false, ownerName: 'Sample Owner',
  email: { send: async (m) => { sent.push(m); return { provider: 'test', messageId: `m-${sent.length}`, threadId: `t-${sent.length}`, to: m.to, subject: m.subject }; } },
  notify: { name: 'test', push: async () => ({ delivered: true }) },
  llm: { fillColumns: async (q) => { read.push(q); return answer(q); } },
};
const api = async (method, url, payload, auth = token) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${auth}` } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
let clock = new Date('2026-12-21T10:00:00Z');
const tick = async (seconds = 21) => { clock = new Date(clock.getTime() + seconds * 1000); await tickScheduler(db, { providers, now: clock, checkCronTriggers: false }); };
const settle = async () => { for (let i = 0; i < 8; i += 1) await tick(); };
const reply = (n, from, body) => handleInboundEvent(db, 'email.reply', { threadId: `t-${n}`, from, subject: 'Re: Quote', body }, { now: clock });
const rowsOf = async (id) => (await api('GET', `/api/tables/${id}`)).body.rows;
const columns = [{ label: 'Price', type: 'money' }, { label: 'Start date', type: 'date' }, { label: 'Insured', type: 'yesno' }];
const newTable = async (name) => (await api('POST', '/api/tables', { name, columns })).body;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'tables-'));
  app = await buildApp({ db, attachmentsDir: dir, apiToken: 'automation', runRecipes: false });
  token = (await api('POST', '/api/auth/setup', { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' }, 'automation')).body.token;
  for (const n of ['One', 'Two', 'Three']) await api('POST', '/api/contacts', { name: `Roofer ${n}`, email: `${n.toLowerCase()}@sample.example`, trades: ['Roofer'] });
});
afterAll(async () => { await app.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });

describe('tables by hand', () => {
  it('makes a table, checks what goes in each column, and keeps values when a column is renamed', async () => {
    const table = await newTable('By hand');
    expect(table.columns.map((c) => c.key)).toEqual(['price', 'start_date', 'insured']);
    const row = (await api('POST', `/api/tables/${table.id}/rows`, { label: 'Sample Ltd', values: { price: '£4,200', start_date: '12/01/2027', insured: 'yes' } })).body;
    expect(row.values).toEqual({ price: 4200, start_date: '2027-01-12', insured: true });
    expect((await api('PATCH', `/api/tables/${table.id}/rows/${row.id}`, { values: { price: 'about four grand' } })).status).toBe(400);
    const renamed = table.columns.map((c) => (c.key === 'price' ? { ...c, label: 'Quote', type: 'text' } : c));
    expect((await api('PATCH', `/api/tables/${table.id}`, { columns: renamed })).body.columns[0]).toEqual({ key: 'price', label: 'Quote', type: 'text' });
    expect((await rowsOf(table.id))[0].values.price).toBe('4200');
    expect((await api('POST', '/api/tables', { name: 'Twice', columns: [{ label: 'Price' }, { label: 'price' }] })).status).toBe(400);
    expect((await api('DELETE', `/api/tables/${table.id}/rows/${row.id}`)).status).toBe(204);
    expect(await rowsOf(table.id)).toEqual([]);
    expect((await api('DELETE', `/api/tables/${table.id}`)).status).toBe(204);
    expect((await api('GET', `/api/tables/${table.id}`)).status).toBe(404);
  });

  it('is only for a signed-in owner', async () => {
    expect((await api('GET', '/api/tables', undefined, 'automation')).status).toBe(403);
    expect((await api('POST', '/api/tables', { name: 'No', columns }, 'automation')).status).toBe(403);
  });
});

describe('a table filled by a recipe', () => {
  const quotes = (table) => createRecipe(db, {
    name: 'Compare quotes', limits: { expiresAfterDays: 14 },
    steps: [
      { id: 'find', type: 'research.find', config: { trade: 'roofer', count: 3 } },
      { id: 'ask', type: 'email.send', config: { to: '{{item.email}}', forEach: '{{steps.find.output.items}}', subject: 'Quote please', body: 'Hello {{item.name}}' } },
      { id: 'wait', type: 'wait.event', config: { kind: 'email.reply', timeoutDays: 5, matchThreadsFrom: 'ask', saveTo: table.id } },
      { id: 'tell', type: 'email.send', config: { to: '{{owner.email}}', subject: 'Your quotes', body: `Here they are.\n\n{{tables.${table.id}.run}}` } },
    ],
  });

  it('adds a row as each reply arrives, updates it, and emails the breakdown when time is up', async () => {
    sent.length = 0;
    const table = await newTable('Roof quotes');
    await api('POST', `/api/tables/${table.id}/rows`, { label: 'Older quote', values: { price: 9999 } });
    const run = await startRun(db, (await quotes(table)).id, { now: clock });
    await settle();
    expect(sent.map((m) => m.to)).toHaveLength(3);
    const [first, second, third] = sent.map((m) => m.to);

    answer = ({ text }) => (text.includes('4,200') ? { price: 4200, start_date: '2027-01-12', insured: true, made_up: 'x' } : { price: 'not sure', insured: null });
    await reply(1, first, 'We can do it for £4,200 from 12 January. Fully insured.');
    expect((await rowsOf(table.id)).find((r) => r.run_id)).toMatchObject({ status: 'reading', source: { from: first } });
    await tick();
    // The run is still waiting for the others, but the first row is already there.
    expect((await getRun(db, run.id)).status).toBe('waiting');
    expect((await rowsOf(table.id)).find((r) => r.run_id)).toMatchObject({ status: 'ready', values: { price: 4200, start_date: '2027-01-12', insured: true } });
    await reply(2, second, 'Happy to look.');
    await tick();
    expect((await rowsOf(table.id)).find((r) => r.source.from === second).values).toEqual({});

    // A revised price changes the same row and leaves the rest of it alone.
    answer = () => ({ price: 3900, start_date: null });
    await reply(1, first, 'We can make that £3,900.');
    await tick();
    const mine = (await rowsOf(table.id)).filter((r) => r.source.from === first);
    expect(mine).toHaveLength(1);
    expect(mine[0].values).toEqual({ price: 3900, start_date: '2027-01-12', insured: true });

    await tick(5 * 86400);
    await settle();
    expect((await getRun(db, run.id)).status).toBe('completed');
    const email = sent.at(-1);
    expect(email.to).toBe('owner@sample.example');
    expect(email.body).toContain('Price: £3,900');
    expect(email.body).toContain('Start date: 12 Jan 2027');
    expect(email.body).toMatch(new RegExp(`No reply from: .*${{ one: 'One', two: 'Two', three: 'Three' }[third.split('@')[0]]}`));
    expect(email.body).not.toContain('Older quote');
    expect(email.body).not.toMatch(/£9,999|\{\{/);
  });

  it('waits for the last reply to be read, and says so when AI can’t read one', async () => {
    sent.length = 0;
    const table = await newTable('Unread quotes');
    const run = await startRun(db, (await quotes(table)).id, { now: clock });
    await settle();
    answer = () => null;
    for (const n of [1, 2, 3]) await reply(n, sent[n - 1].to, 'Price is £10');
    await tickScheduler(db, { providers, now: clock, checkCronTriggers: false });
    expect(sent).toHaveLength(3);
    for (let i = 0; i < 16; i += 1) await tick(61);
    expect(sent).toHaveLength(4);
    expect(sent[3].body).toContain('Couldn’t be read');
    const row = (await rowsOf(table.id))[0];
    expect(row.status).toBe('failed');
    answer = () => ({ price: 10 });
    expect((await api('POST', `/api/tables/${table.id}/rows/${row.id}/read`)).status).toBe(200);
    await tick();
    expect((await rowsOf(table.id)).find((r) => r.id === row.id)).toMatchObject({ status: 'ready', values: { price: 10 } });
    expect((await getRun(db, run.id)).status).toBe('completed');
  });

  it('picks up a revised price from the inbox after everyone has answered', async () => {
    sent.length = 0;
    const table = await newTable('Late change');
    const recipe = await createRecipe(db, { name: 'Late', steps: [
      { id: 'ask', type: 'email.send', config: { to: 'one@sample.example', subject: 'Quote', body: 'Hi' } },
      { id: 'wait', type: 'wait.event', config: { kind: 'email.reply', timeoutDays: 5, matchThreadsFrom: 'ask', saveTo: table.id } },
      { id: 'hold', type: 'wait.duration', config: { days: 2 } },
    ] });
    await startRun(db, recipe.id, { now: clock });
    await settle();
    answer = () => ({ price: 100 });
    await reply(1, 'one@sample.example', '£100');
    await settle();
    answer = () => ({ price: 90 });
    await db.query(`INSERT INTO emails (id, message_id, direction, from_address, subject, body_text, thread_ref, received_at)
      VALUES ('later-email', 'later-message', 'in', 'One@sample.example', 'Re: Quote', 'Make it £90', 't-1', $1)`, [new Date(clock.getTime() + 1000).toISOString()]);
    await tick();
    const rows = await rowsOf(table.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ values: { price: 90 }, source: { emailId: 'later-email' } });
    const times = read.length;
    await tick();
    expect(read).toHaveLength(times);
  });

  it('adds a row from a step, using what is written there and AI for the rest', async () => {
    const table = await newTable('Steps');
    const recipe = await createRecipe(db, { name: 'Add one', steps: [
      { id: 'add', type: 'table.add', config: { tableId: table.id, label: 'Sample Ltd', values: { price: '£50' }, text: 'They are insured' } },
    ] });
    read.length = 0;
    answer = () => ({ insured: true, price: 1 });
    await startRun(db, recipe.id, { now: clock });
    await settle();
    expect(read[0].columns.map((c) => c.key)).toEqual(['start_date', 'insured']);
    expect((await rowsOf(table.id))[0]).toMatchObject({ label: 'Sample Ltd', status: 'ready', values: { price: 50, insured: true } });
  });

  it('replays an unkeyed table write without duplicating its row', async () => {
    const { writeToTable } = await import('../src/domain/dataTables.js');
    const recipe = await createRecipe(db, { name: 'Quotes', steps: [{ id: 'note', type: 'log', config: { text: 'Hello' } }] });
    const run = await startRun(db, recipe.id, { now: clock });
    const input = { run, stepRun: { id: 'first' }, cfg: { table: 'Retry test', row: { Name: 'Sample' } } };
    const first = await writeToTable(db, input);
    const again = await writeToTable(db, input);
    expect(again.rowId).toBe(first.rowId);
    await writeToTable(db, { ...input, stepRun: { id: 'second' } });
    expect(await rowsOf(first.tableId)).toHaveLength(2);
    await settle();
  });

  it('saves nothing in a dry run', async () => {
    const table = await newTable('Dry');
    const recipe = await quotes(table);
    const res = await api('POST', `/api/recipes/${recipe.id}/dry-run`, {});
    expect(res.status).toBeLessThan(300);
    expect(res.body.status).toBe('completed');
    expect(await rowsOf(table.id)).toEqual([]);
  });
});

it('carries on when time runs out only if replies go to a table and no other way was chosen', () => {
  const wait = (extra) => ({ id: 'w', type: 'wait.event', config: { timeoutDays: 1 }, ...extra });
  const next = (step) => resolveNextStepId(step, 'onTimeout', [step, { id: 'after' }]);
  expect(next(wait())).toBe(null);
  expect(next(wait({ config: { saveTo: 'x' } }))).toBe('after');
  expect(next(wait({ config: { saveTo: 'x' }, next: { onTimeout: null } }))).toBe(null);
});

it('sends AI the columns and the message, and gives nothing back without a model or a proper answer', async () => {
  const asked = [];
  const model = (content) => createLlmProvider({
    askAi: { url: 'http://ai.sample.example/v1', model: 'sample' },
    fetchImpl: async (_url, init) => { asked.push(JSON.parse(init.body)); return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { headers: { 'content-type': 'application/json' } }); },
  });
  const question = { columns: [{ key: 'price', label: 'Price', type: 'money' }], text: 'It is £50', current: { price: 40 } };
  expect(await model('{"values":{"price":50}}').fillColumns(question)).toEqual({ price: 50 });
  expect(JSON.stringify(asked[0])).toContain('It is £50');
  expect(await model('{"price":50}').fillColumns(question)).toBe(null);
  expect(await createLlmProvider({}).fillColumns(question)).toBe(null);
});
