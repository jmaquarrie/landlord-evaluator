// A server at home has no public address, so Vapi can't report back. NectarOS asks for the result instead.
import { approvedToSend } from './approved.js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { collectFinishedCalls, processCallEvent, queueCall, syncVapiCalls } from '../src/domain/recipes/calls.js';
import { VapiCallProvider } from '../src/domain/recipes/providers.js';

let db;
const now = new Date();
const ago = (s) => new Date(now.getTime() - s * 1000).toISOString();
const calls = {};
const sent = [];
const fetchImpl = async (url, init = {}) => {
  if (init.method === 'POST') { sent.push(JSON.parse(init.body)); return Response.json({ id: 'v-new', status: 'queued' }); }
  const id = String(url).split('/call/')[1];
  if (!id) return Response.json(String(url).includes('/call') ? Object.values(calls) : []);
  return calls[id] ? Response.json(calls[id]) : new Response('', { status: 404 });
};
const vapi = (more = {}) => new VapiCallProvider({ apiKey: 'k', phoneNumberId: 'p', fetchImpl, ...more });
const row = async (id) => (await db.query('SELECT * FROM call_records WHERE provider_call_id = $1', [id])).rows[0];
const collect = (provider = vapi(), errors = []) => collectFinishedCalls(db, { vapi: provider, now, onReport: (r) => processCallEvent(db, r), onError: (e) => errors.push(e.message) });
const queue = (id) => queueCall(db, { provider: 'vapi', providerCallId: id }, { phone: '+447700900001', contactId: 'c', now: new Date(now.getTime() - 300000) });

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  await db.query("INSERT INTO contacts (id, name, phone) VALUES ('c', 'Sam Sample', '07700 900001')");
});
afterAll(() => db.close());

it('places a call without a public address, and asks Vapi to report back only when it can', async () => {
  await vapi().placeCall({ to: '+447700900001', brief: 'Hello', clearance: await approvedToSend(db, { channel: 'call', to: '+447700900001', body: 'Hello' }) });
  await vapi({ callbackUrl: 'https://example.test/webhooks/calls/vapi', webhookSecret: 's' }).placeCall({ to: '+447700900001', brief: 'Hello', clearance: await approvedToSend(db, { channel: 'call', to: '+447700900001', body: 'Hello' }) });
  expect(sent[0].assistant.server).toBeUndefined();
  expect(sent[1].assistant.server).toEqual({ url: 'https://example.test/webhooks/calls/vapi', secret: 's' });
});

it('waits for the call and its summary, then files it once', async () => {
  await queue('a');
  calls.a = { id: 'a', type: 'outboundPhoneCall', status: 'in-progress', startedAt: ago(200) };
  expect(await collect()).toBe(0);
  calls.a = { ...calls.a, status: 'ended', endedAt: ago(5), endedReason: 'customer-ended-call' };
  expect(await collect()).toBe(0);
  // A long outage must not let history import skip the follow-up on recovery.
  await db.query("UPDATE call_records SET started_at=$1 WHERE provider_call_id='a'", [ago(7200)]);
  // Opening the Calls page meanwhile must not take it first and skip the follow-up.
  await syncVapiCalls(db, { apiKey: 'k', fetchImpl, now });
  expect(await row('a')).toMatchObject({ status: 'queued', history_only: false });
  calls.a = { ...calls.a, transcript: 'AI: Hello.\nUser: Friday is fine. Please stop calling me.', analysis: { summary: 'Agreed Friday.' } };
  expect(await collect()).toBe(1);
  expect(await row('a')).toMatchObject({ status: 'completed', summary: 'Agreed Friday.', contact_id: 'c', duration_sec: 195, verified_report_at: expect.anything() });
  expect((await db.query("SELECT do_not_call FROM contacts WHERE id = 'c'")).rows[0].do_not_call).toBe(true);
  expect(await collect()).toBe(0);
});

it('files an unanswered call without a summary, and one bad reply does not stop the rest', async () => {
  await queue('missing');
  await queue('b');
  calls.b = { id: 'b', type: 'outboundPhoneCall', status: 'ended', startedAt: ago(200), endedAt: ago(90), endedReason: 'customer-did-not-answer' };
  const errors = [];
  expect(await collect(vapi(), errors)).toBe(1);
  expect((await row('b')).status).toBe('no_answer');
  expect(errors).toEqual(['Vapi getCall failed (404)']);
});

it('lets a webhook go first, then steps in if it was lost', async () => {
  const both = vapi({ callbackUrl: 'https://example.test/webhooks/calls/vapi', webhookSecret: 's' });
  await queue('d');
  calls.d = { id: 'd', type: 'outboundPhoneCall', status: 'ended', startedAt: ago(250), endedAt: ago(100), endedReason: 'customer-ended-call', analysis: { summary: 'Done.' } };
  expect(await collect(both)).toBe(0);
  calls.d.endedAt = ago(200);
  expect(await collect(both)).toBe(1);
});

it('sends the assistant\'s own model with the prompt, because Vapi rejects a model override without one', async () => {
  const posts = [];
  let assistantReads = 0;
  const stub = async (url, init = {}) => {
    if (String(url).includes('/assistant/')) {
      assistantReads += 1;
      return Response.json({ id: 'as-1', llm: { provider: 'vapi', model: 'sapien' } });
    }
    posts.push(JSON.parse(init.body));
    return Response.json({ id: `v-${posts.length}`, status: 'queued' });
  };
  const provider = new VapiCallProvider({ apiKey: 'k', phoneNumberId: 'p', assistantId: 'as-1', fetchImpl: stub });

  await provider.placeCall({ to: '+447****0001', brief: 'Ask about the boiler', clearance: await approvedToSend(db, { channel: 'call', to: '+447****0001', body: 'Ask about the boiler' }) });
  expect(posts[0].assistantId).toBe('as-1');
  // Without provider and model Vapi answers 400: assistantOverrides.model.provider must be one of...
  expect(posts[0].assistantOverrides.model).toMatchObject({ provider: 'vapi', model: 'sapien' });
  expect(posts[0].assistantOverrides.model.messages[0]).toMatchObject({ role: 'system' });
  expect(posts[0].assistantOverrides.model.messages[0].content).toContain('Ask about the boiler');

  await provider.placeCall({ to: '+447****0001', brief: 'Second call', clearance: await approvedToSend(db, { channel: 'call', to: '+447****0001', body: 'Second call' }) });
  expect(posts[1].assistantOverrides.model).toMatchObject({ provider: 'vapi', model: 'sapien' });
  // Read once per assistant, not once per call.
  expect(assistantReads).toBe(1);
});

it('rotates the recovery window past twenty unfinished calls', async () => {
  for (let i = 0; i < 21; i++) await queue('stalled-' + i);
  const checked = new Set();
  const provider = { name: 'vapi', apiKey: 'sample', async getCall(id) { checked.add(id); return { status: 'queued' }; } };
  await collect(provider);
  await collect(provider);
  expect([...checked].filter((id) => id.startsWith('stalled-'))).toHaveLength(21);
});
