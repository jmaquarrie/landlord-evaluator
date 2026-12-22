import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

const AUTOMATION = 'automation-token-for-tests';
let db, app, owner, sam;
const dialled = [];
let answer = () => Response.json({ id: `vapi-${dialled.length}`, status: 'queued' });
let script = [];
const fetchImpl = async (url, options) => {
  if (String(url).startsWith('http://hermes.test')) {
    const next = script.shift();
    return Response.json({ usage: {}, choices: [{ message: { content: typeof next === 'string' ? next : '```nectar\n' + JSON.stringify({ actions: next }) + '\n```' } }] });
  }
  if (String(url) !== 'https://api.vapi.ai/call') throw new Error('nothing else may be contacted');
  dialled.push(JSON.parse(options.body));
  return answer();
};
const call = async (method, url, payload, as = owner) => {
  const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${as}` } });
  return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.body };
};
const ask = (payload = {}, as = AUTOMATION) => call('POST', '/api/approvals', { kind: 'call', payload: { contactId: sam.id, brief: 'Ask Sam when the roof quote will be ready.', ...payload } }, as);
const approve = (id, extra = {}, as = owner) => call('POST', `/api/approvals/${id}/decide`, { decision: 'approve', ...extra }, as);
const setting = (key, value) => db.query(`INSERT INTO settings (key, effective_from, value) VALUES ($1, '1900-01-01', $2) ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value`, [key, JSON.stringify(value)]);
let limits;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(join(tmpdir(), 'nectar-call-')), apiToken: AUTOMATION, fetchImpl, freeagent: null, statementAi: null,
    agent: { notify: null, askAi: null, env: { HERMES_URL: 'http://hermes.test:8642', HERMES_KEY: 'k', PUBLIC_URL: 'https://example.test', VAPI_API_KEY: 'test', VAPI_PHONE_NUMBER_ID: 'test', VAPI_WEBHOOK_SECRET: 'test' } } });
  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Sample Owner', password: 'long-enough-password' }, AUTOMATION)).body.token;
  sam = (await call('POST', '/api/contacts', { name: 'Sam Sample', phone: '07700 900123' })).body;
  await setting('recipe_providers', { calls: 'vapi' });
  limits = (await db.query("SELECT value FROM settings WHERE key = 'recipe_limits' ORDER BY effective_from DESC LIMIT 1")).rows[0]?.value || {};
});
afterAll(() => app?.close());
beforeEach(async () => {
  dialled.length = 0;
  answer = () => Response.json({ id: `vapi-${Math.random()}`, status: 'queued' });
  await db.query('DELETE FROM call_records');
  await db.query("UPDATE approvals SET status = 'rejected' WHERE status = 'pending'");
  await setting('recipe_limits', { ...limits, callAnyTime: true, maxAttemptsPerContactPerDay: 5 });
});

describe('a call an assistant asks for', () => {
  it('rings the saved number once, only when a person approves', async () => {
    const { body: a, status } = await ask({ to: '+447700900999' });
    expect(status).toBe(201);
    expect(a).toMatchObject({ status: 'pending', executor: 'app', title: 'Call Sam Sample on +447700900123', payload: { to: '+447700900123' } });
    expect((await approve(a.id, {}, AUTOMATION)).status).toBe(403);
    expect(dialled).toEqual([]);
    const done = await approve(a.id, { payload: { brief: 'Ask Sam for the roof quote by Friday.', to: '+447700900999', contactId: 'someone-else' } });
    expect(done.body, JSON.stringify(done.body)).toMatchObject({ status: 'done', result: { simulated: false } });
    expect(dialled).toHaveLength(1);
    expect(dialled[0].customer.number).toBe('+447700900123');
    expect(JSON.stringify(dialled[0])).toContain('roof quote by Friday');
    expect((await db.query('SELECT status, contact_id FROM call_records WHERE id = $1', [done.body.result.callId])).rows[0]).toEqual({ status: 'queued', contact_id: sam.id });
    expect((await approve(a.id)).status).toBe(409);
    expect(dialled).toHaveLength(1);
  });

  it('two presses at once ring once', async () => {
    const { body: a } = await ask();
    const both = await Promise.all([approve(a.id), approve(a.id)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(dialled).toHaveLength(1);
  });

  it('stays waiting, with the reason, when it cannot be made yet', async () => {
    const { body: a } = await ask();
    await setting('recipe_kill_switch', { enabled: true, reason: 'Paused' });
    expect((await approve(a.id)).status).toBe(400);
    await setting('recipe_kill_switch', { enabled: false });
    await call('PATCH', `/api/contacts/${sam.id}`, { phone: '07700 900555' });
    expect((await approve(a.id)).body.error).toContain('number has changed');
    await call('PATCH', `/api/contacts/${sam.id}`, { phone: '07700 900123' });
    expect(dialled).toEqual([]);
    expect((await approve(a.id)).body.status).toBe('done');
  });

  it('says so when the provider does not confirm, and does not ring again', async () => {
    const { body: a } = await ask();
    answer = () => { throw new Error('response lost'); };
    const r = await approve(a.id);
    expect(r.body).toMatchObject({ status: 'failed', result: { error: expect.stringContaining("wasn't confirmed") } });
    expect(dialled).toHaveLength(1);
  });

  it('says nobody was rung when calls are simulated', async () => {
    await setting('recipe_providers', { calls: 'mock' });
    const { body: a } = await ask();
    expect((await approve(a.id)).body).toMatchObject({ status: 'done', result: { simulated: true } });
    expect(dialled).toEqual([]);
    await setting('recipe_providers', { calls: 'vapi' });
  });

  it('refuses a request that could never ring anyone', async () => {
    expect((await ask({ contactId: null })).status).toBe(400);
    expect((await ask({ brief: ' ' })).status).toBe(400);
    const none = (await call('POST', '/api/contacts', { name: 'No Number' })).body;
    expect((await ask({ contactId: none.id })).body.error).toContain('no phone number');
    const never = (await call('POST', '/api/contacts', { name: 'Never Call', phone: '07700 900777', do_not_call: true })).body;
    expect((await ask({ contactId: never.id })).status).toBe(400);
    // The loose proposal that used to be approved and then forgotten.
    expect((await call('POST', '/api/approvals', { kind: 'other', title: 'Call Sam about the roof', executor: 'hermes' }, AUTOMATION)).body.error).toContain('propose_call');
    expect((await call('POST', '/api/approvals', { kind: 'other', title: 'Renew the listing' }, AUTOMATION)).status).toBe(201);
  });

  it('asking again replaces the one waiting', async () => {
    const first = (await ask()).body;
    const second = (await ask({ brief: 'Ask Sam for a date.' })).body;
    expect((await approve(first.id)).status).toBe(409);
    expect((await approve(second.id)).body.status).toBe('done');
    expect(dialled).toHaveLength(1);
  });

  it('rings when approved from Telegram too', async () => {
    const { saveProviderSecrets } = await import('../src/domain/recipes/providers.js');
    await setting('recipe_providers', { calls: 'vapi', notify: 'telegram', telegramEnabled: true, telegramChatId: '555111222' });
    await saveProviderSecrets(db, { telegramWebhookSecret: 'tg-secret' });
    const { body: a } = await ask();
    const press = () => app.inject({ method: 'POST', url: '/api/recipes/webhooks/telegram', headers: { 'x-telegram-bot-api-secret-token': 'tg-secret' },
      payload: { callback_query: { id: 'cb', data: `ap:${a.id}:approve`, message: { chat: { id: 555111222 }, message_id: 1 } } } });
    await press();
    await press();
    expect((await db.query('SELECT status, decided_by FROM approvals WHERE id = $1', [a.id])).rows[0]).toEqual({ status: 'done', decided_by: 'telegram' });
    expect(dialled).toHaveLength(1);
    await setting('recipe_providers', { calls: 'vapi' });
  });

  it('works from Ask: a card to check, then Call now', async () => {
    const chat = async (message, replies, conversationId) => {
      script = [...replies];
      const { body } = await call('POST', '/api/hermes/chat', { message, conversationId, agent: 'env::m' });
      return body.split('\n\n').filter(Boolean).map((b) => JSON.parse(/^data: (.*)$/m.exec(b)[1]));
    };
    const events = await chat('Call Sam about the quote', [[{ tool: 'request_call', args: { contact_id: sam.id, brief: 'Ask about the roof quote.' } }], 'Press Call now when ready.']);
    const card = events.at(-1).message.actions[0];
    expect(card).toMatchObject({ kind: 'call', state: 'waiting', call: { to: '+447700900123', brief: 'Ask about the roof quote.' } });
    expect(dialled).toEqual([]);
    expect((await approve(card.approval_id)).body.status).toBe('done');
    const again = (await call('GET', `/api/hermes/conversations/${events[0].conversationId}`)).body.messages.find((m) => m.actions).actions[0];
    expect(again).toMatchObject({ state: 'placed', call: { simulated: false } });
    expect(dialled).toHaveLength(1);
  });
});
