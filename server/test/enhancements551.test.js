// F-551 to F-579: the server side.
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { plainSummary, recipeSummary } from '../src/domain/recipes/summary.js';
import { tidyDirectCalls } from '../src/domain/directCalls.js';
import { processCallEvent } from '../src/domain/recipes/calls.js';
import { changesInWords } from '../src/domain/stepsTaken.js';

const TOKEN = 'test-automation-token';
let db; let app; let owner; let dir; let telnyxCalls = [];
const fetchImpl = async (url, init = {}) => {
  telnyxCalls.push({ url: String(url), auth: init.headers?.authorization, body: init.body });
  if (String(url).endsWith('/token')) return new Response('header.payload.signature', { status: 201 });
  if (String(url).endsWith('/telephony_credentials')) return new Response(JSON.stringify({ data: { id: 'cred-1' } }), { status: 201 });
  return new Response('{}', { status: 404 });
};
const send = async (method, url, payload, token = owner) => {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload }), headers: { authorization: `Bearer ${token}` } });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* a file */ }
  return { status: res.statusCode, body, headers: res.headers };
};
const ok = async (...args) => { const r = await send(...args); expect(r.status, JSON.stringify(r.body)).toBeLessThan(300); return r.body; };

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'nectar-551-'));
  app = await buildApp({ db, attachmentsDir: dir, apiToken: TOKEN, fetchImpl, agent: { env: {}, askAi: null } });
  owner = (await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { email: 'owner@sample.example', name: 'Sample Owner', password: 'correct horse battery staple' } })).json().token;
  await ok('PUT', '/api/config/settings/email', { value: { accounts: [{ address: 'me@sample.example' }], sendVia: 'hermes' } });
});

const email = (over = {}) => db.query(`INSERT INTO emails (id, message_id, mailbox, direction, from_address, from_name, to_addresses, subject, body_text, status)
  VALUES ($1, $1, 'me@sample.example', 'in', 'agent@sample.example', 'Sample Agent', '{me@sample.example}', 'Boiler', 'It is broken', 'read')`, [over.id || 'mail-1']);

describe('what a recipe does, in words (F-551)', () => {
  it('lists the steps without AI, asks the AI once, and again only after a change that matters', async () => {
    const recipe = await ok('POST', '/api/recipes', { name: 'Chase', trigger: { kind: 'manual' }, inputs: [], limits: {}, steps: [{ id: 'a', type: 'log', config: { text: 'x' } }] });
    expect(plainSummary(recipe)).toBe('Writes a note.');
    expect((await ok('POST', `/api/recipes/${recipe.id}/summary`)).source).toBe('steps');
    let asked = 0;
    const ai = { url: 'http://ai.local/v1', model: 'm', key: 'k' };
    const model = async () => { asked += 1; return new Response(JSON.stringify({ choices: [{ message: { content: '{"summary":"It writes a note."}' } }] }), { status: 200, headers: { 'content-type': 'application/json' } }); };
    expect(await recipeSummary(db, recipe.id, { ai, fetchImpl: model })).toMatchObject({ text: 'It writes a note.', source: 'ai' });
    await ok('PUT', `/api/recipes/${recipe.id}`, { ...recipe, name: 'Chase again' });
    await recipeSummary(db, recipe.id, { ai, fetchImpl: model });
    expect(asked).toBe(1);
  });
});

describe('preferences (F-553, F-557, F-570)', () => {
  it('keeps default dates, list columns and the order of the headline figures', async () => {
    const saved = await ok('PATCH', '/api/auth/preferences', { reportDates: 'years:1', listColumns: { one: ['name', 'name', 'phone'] }, todayCards: { day: '2026-12-26', hidden: [], figures: ['b', 'a'] } });
    const p = saved.preferences || saved;
    expect(p.reportDates).toBe('years:1');
    expect(p.listColumns).toEqual({ one: ['name', 'phone'] });
    expect(p.todayCards.figures).toEqual(['b', 'a']);
    expect((await send('PATCH', '/api/auth/preferences', { reportDates: 'forever' })).status).toBe(400);
  });
});

describe('smart lists (F-568)', () => {
  it('gives everyone on a list with a value for each column, and checks lists on request', async () => {
    await ok('POST', '/api/contacts', { name: 'Sample Agent One', kind: 'agent' });
    const list = await ok('POST', '/api/data-automation/rules', { kind: 'list', record_type: 'contact', name: 'Agents', spec: { conditions: [{ field: 'kind', op: 'eq', value: 'agent' }] } });
    const seen = await ok('GET', `/api/data-automation/lists/${list.id}`);
    expect(seen.rows.map((r) => r.name)).toContain('Sample Agent One');
    expect(seen.rows[0].values).toHaveProperty('kind');
    expect(await ok('POST', '/api/data-automation/refresh')).toHaveProperty('started');
    expect((await send('GET', '/api/data-automation/lists/nope')).status).toBe(404);
  });
});

describe('steps on an email’s and a call’s timeline (F-563)', () => {
  it('puts changes in plain words and leaves out reading', () => {
    expect(changesInWords({ status: 'new' }, { status: 'read' })).toEqual([]);
    expect(changesInWords({ status: 'read', tags: ['a'] }, { status: 'done', tags: ['a', 'invoice'] }).map((s) => s.text)).toEqual(['Archived', 'Tagged #invoice']);
    expect(changesInWords({ deal_id: null }, { deal_id: 'd1' })[0]).toMatchObject({ text: 'Linked to an opportunity', href: '#/deal/d1' });
  });
  it('shows one-shots, tags and records made from an email, oldest first', async () => {
    await email();
    await ok('PATCH', '/api/email/mail-1', { tags: ['invoice'] });
    await ok('POST', '/api/contacts?from_email=mail-1', { name: 'Sample Plumber', phone: '07700 900111' });
    const one = await ok('POST', '/api/recipes', { name: 'Chase the agent', is_one_shot: true, attached_record_type: 'email', attached_record_id: 'mail-1', trigger: { kind: 'manual' }, inputs: [], limits: {}, steps: [{ id: 'a', type: 'log', config: { text: 'x' } }] });
    const before = await ok('GET', '/api/steps-taken/email/mail-1');
    expect(before.map((s) => s.text)).toEqual(['Tagged #invoice', 'Contact made', 'One-shot attached']);
    await db.query("INSERT INTO recipe_runs (id, recipe_id, recipe_version, status, one_shot, record_type, record_id) VALUES ('run-1', $1, 1, 'completed', true, 'email', 'mail-1')", [one.id]);
    const after = await ok('GET', '/api/steps-taken/email/mail-1');
    expect(after.at(-1)).toMatchObject({ text: 'Put in a one-shot', detail: 'Chase the agent', state: 'Finished', href: '#/recipes/runs/run-1' });
    expect(after.some((s) => s.text === 'One-shot attached')).toBe(false);
    expect((await send('GET', '/api/steps-taken/contact/x')).status).toBe(400);
  });
  it('shows what was made from a call', async () => {
    const call = await ok('POST', '/api/calls/log-manual', { phone: '07700 900112', direction: 'inbound', summary: 'Rang about the boiler' });
    await ok('POST', `/api/viewings?from_call=${call.id}`, { title: 'Look at the boiler', scheduled_for: '2027-01-05T10:00:00Z', event_type: 'event' });
    await ok('POST', `/api/calls/${call.id}/archive`);
    expect((await ok('GET', `/api/steps-taken/call/${call.id}`)).map((s) => s.text)).toEqual([expect.stringMatching(/ made$/), 'Archived']);
  });
});

describe('what came of an AI call (F-566)', () => {
  it('goes on Today once and leaves no email to approve', async () => {
    const event = { provider: 'mock', providerCallId: 'ai-1', direction: 'outbound', toNumber: '+447700900113', status: 'completed', summary: 'They can come on Tuesday.' };
    const saved = await processCallEvent(db, event, {});
    const notices = (await ok('GET', '/api/today-notices')).filter((n) => n.record_id === saved.id);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ record_type: 'call', message: 'They can come on Tuesday.' });
    expect((await db.query("SELECT 1 FROM approvals WHERE kind = 'email'")).rows).toHaveLength(0);
  });
});

describe('a new blank email (F-574)', () => {
  it('goes to the address typed, and only a signed-in owner can send one', async () => {
    const mail = { blank: true, mailbox: 'me@sample.example', to: 'new.person@sample.example', subject: 'Hello', body: 'Are you free?' };
    expect((await send('POST', '/api/email/compose', { ...mail, blank: false })).status).toBe(400);
    expect((await send('POST', '/api/email/compose', { ...mail, to: 'nobody' })).status).toBe(400);
    expect((await send('POST', '/api/email/compose', mail, TOKEN)).status).toBe(403);
    const { id } = await ok('POST', '/api/email/compose', mail);
    const a = (await db.query('SELECT * FROM approvals WHERE id = $1', [id])).rows[0];
    expect(a).toMatchObject({ status: 'approved', record_type: null });
    expect(a.payload.to).toEqual(['new.person@sample.example']);
  });
});

describe('calls you make yourself (F-565)', () => {
  const sound = (id, bytes = 'sound') => app.inject({ method: 'POST', url: `/api/direct-calls/${id}/recording`,
    headers: { authorization: `Bearer ${owner}`, 'content-type': 'multipart/form-data; boundary=X' },
    payload: `--X\r\nContent-Disposition: form-data; name="file"; filename="call"\r\nContent-Type: audio/webm\r\n\r\n${bytes}\r\n--X--\r\n` });

  it('says what is missing, then signs the browser in without ever giving it the key', async () => {
    const early = await send('POST', '/api/direct-calls', { phone: '07700 900114' });
    expect(early.status).toBe(400);
    expect(early.body.error).toMatch(/Telnyx API key/);
    const s = await ok('PUT', '/api/settings/direct-calls', { apiKey: 'KEY-secret', connectionId: '1234567890', fromNumber: '01632 960000' });
    expect(s).toMatchObject({ ready: true, fromNumber: '+441632960000' });
    expect(JSON.stringify(s)).not.toContain('KEY-secret');
    const call = await ok('POST', '/api/direct-calls', { phone: '07700 900114', record: true });
    expect(call).toMatchObject({ to: '+447700900114', from: '+441632960000', token: 'header.payload.signature' });
    await ok('POST', '/api/direct-calls', { phone: '07700 900114' });
    expect(telnyxCalls.filter((c) => c.url.endsWith('/telephony_credentials'))).toHaveLength(1); // the sign-in is kept
    expect((await db.query('SELECT after FROM audit_log')).rows.some((r) => JSON.stringify(r).includes('KEY-secret'))).toBe(false);
  });
  it('keeps the outcome, notes and recording, plays it back, and deletes the sound with the call', async () => {
    await email({ id: 'mail-2' });
    const { id } = await ok('POST', '/api/direct-calls', { phone: '07700 900115', record: true, source: { type: 'email', id: 'mail-2' } });
    await ok('POST', `/api/direct-calls/${id}/finish`, { status: 'completed', durationSec: 61.4 });
    expect((await sound(id)).statusCode).toBe(200);
    expect((await sound(id)).statusCode).toBe(409);
    await ok('POST', `/api/direct-calls/${id}/finish`, { status: 'completed', notes: 'Coming Tuesday' });
    expect(await ok('GET', `/api/calls/${id}`)).toMatchObject({ provider: 'telnyx', status: 'completed', duration_sec: 61, summary: 'Coming Tuesday' });
    const played = await send('GET', `/api/calls/${id}/recording`);
    expect(played.body).toBe('sound');
    expect(played.headers['content-type']).toMatch(/audio\/webm/);
    expect((await ok('GET', '/api/steps-taken/email/mail-2')).at(-1).text).toMatch(/^You called/);
    await ok('DELETE', `/api/calls/${id}`);
    expect(await readdir(path.join(dir, 'calls'))).toEqual([]);
  });
  it('refuses automations and people marked do not call, and clears old sound and unfinished calls', async () => {
    expect((await send('POST', '/api/direct-calls', { phone: '07700 900116' }, TOKEN)).status).toBe(403);
    await ok('POST', '/api/contacts', { name: 'Sample Person', phone: '07700 900117', do_not_call: true });
    expect((await send('POST', '/api/direct-calls', { phone: '07700 900117', by: 'phone' })).body.error).toMatch(/do not call/);
    const { id } = await ok('POST', '/api/direct-calls', { phone: '07700 900118' });
    await sound(id);
    await tidyDirectCalls(db, { dir, now: new Date(Date.now() + 100 * 86400000) });
    expect(await readdir(path.join(dir, 'calls'))).toEqual([]);
    expect((await ok('GET', `/api/calls/${id}`)).status).toBe('failed');
  });
});
