// Recordings are fetched from Vapi with its key; numbers and models are sent the way Vapi accepts.
import { approvedToSend } from './approved.js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { purgeExpiredRecordings, queueCall, syncVapiCalls } from '../src/domain/recipes/calls.js';
import { TwilioSmsProvider, VapiCallProvider } from '../src/domain/recipes/providers.js';
import { recordingOf } from '../src/domain/recipes/recordings.js';
import { normalizePhone } from '../src/domain/phone.js';
import { hasRecording } from '../../src/lib/callRecording.js';

let db;
let app;
let answers = {};
let asked = [];
const fetchImpl = async (url, init = {}) => {
  asked.push({ url: String(url), key: init.headers?.authorization || null });
  const make = answers[String(url)];
  return make ? make() : new Response('{}', { status: 404 });
};
const moved = (to) => () => new Response(null, { status: 302, headers: { location: to } });
const sound = (type) => () => new Response('SOUND', { headers: { 'content-type': type } });
const at = 'https://api.vapi.ai/call/v1';
const auth = { authorization: 'Bearer own-tok' };
const get = (id = 'k1', headers = auth) => app.inject({ url: `/api/calls/${id}/recording`, headers });
const add = (id, vapiId, more = {}) => db.query(
  `INSERT INTO call_records (id, direction, provider, provider_call_id, started_at, duration_sec, status, recording_expires_at)
   VALUES ($1, 'outbound', $2, $3, $4, 60, 'completed', $5)`,
  [id, more.provider || 'vapi', vapiId, more.started || new Date().toISOString(), more.expires || null]);

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, fetchImpl, apiToken: 'tok', logger: false, attachmentsDir: join(tmpdir(), 'nectar-call-recordings-test') });
  await db.query("INSERT INTO users (id, email, name, role, password_hash) VALUES ('o', 'o@example.test', 'O', 'owner', 'x')");
  await db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (encode(sha256('own-tok'::bytea), 'hex'), 'o', now() + interval '1 day')");
  await app.inject({ method: 'PUT', url: '/api/settings/providers', headers: auth, payload: { vapiApiKey: 'vapi-key' } });
  await add('k1', 'v1');
  await add('old', 'v-old', { started: '2026-01-01T00:00:00Z' });
  await add('gone', 'v-gone', { expires: '2026-01-01T00:00:00Z' });
  await add('mock', 'm1', { provider: 'mock' });
  await db.query("INSERT INTO users (id, email, name, role, password_hash) VALUES ('m', 'm@example.test', 'M', 'member', 'x')");
  await db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (encode(sha256('m-tok'::bytea), 'hex'), 'm', now() + interval '1 day')");
});
afterAll(async () => { await app.close(); await db.close(); });

it('plays a recording, and keeps the key away from the address Vapi sends it to', async () => {
  answers = { [`${at}/mono-recording`]: moved('https://files.example.test/a.mp3?sig=1'), 'https://files.example.test/a.mp3?sig=1': sound('binary/octet-stream') };
  asked = [];
  const res = await get();
  expect(res.statusCode).toBe(200);
  expect(res.body).toBe('SOUND');
  expect(res.headers['content-type']).toBe('audio/mpeg');
  expect(res.headers['cache-control']).toContain('no-store');
  expect(asked).toEqual([{ url: `${at}/mono-recording`, key: 'Bearer vapi-key' }, { url: 'https://files.example.test/a.mp3?sig=1', key: null }]);
});

it('falls back to stereo, and says plainly why there is nothing to play', async () => {
  answers = { [`${at}/stereo-recording`]: sound('audio/wav') };
  expect((await get()).headers['content-type']).toBe('audio/wav');
  answers = {};
  let res = await get();
  expect([res.statusCode, res.json().error]).toEqual([404, expect.stringContaining('no recording for this call')]);
  answers = { [`${at}/mono-recording`]: () => new Response('', { status: 401 }) };
  res = await get();
  expect([res.statusCode, res.json().error]).toEqual([400, expect.stringContaining('refused your API key')]);
  answers = { [`${at}/mono-recording`]: moved('http://192.168.1.1/x') };
  asked = [];
  expect((await get()).statusCode).toBe(400);
  expect(asked).toHaveLength(1);
});

it('does not fetch past the retention date, for simulated calls, or for a member', async () => {
  asked = [];
  for (const id of ['old', 'gone', 'mock']) expect((await get(id)).statusCode).toBe(404);
  expect([401, 403]).toContain((await get('k1', { authorization: 'Bearer m-tok' })).statusCode);
  expect(asked).toEqual([]);
});

it('a sync notes a recording in its newer place, and never brings back one that was cleared', async () => {
  const list = [{ id: 'v-sync', type: 'outboundPhoneCall', status: 'ended', startedAt: new Date().toISOString(), durationSeconds: 9, artifact: { recording: { mono: { combinedUrl: 'https://x.example.test/m.wav' } } } }];
  const sync = (now = new Date()) => syncVapiCalls(db, { apiKey: 'k', now, fetchImpl: async (u) => Response.json(String(u).includes('/call?') ? list : []) });
  const saved = async () => (await db.query("SELECT recording_url FROM call_records WHERE provider_call_id = 'v-sync'")).rows[0].recording_url;
  await sync();
  expect(await saved()).toBe('https://x.example.test/m.wav');
  const later = new Date(Date.now() + 100 * 86400000);
  await purgeExpiredRecordings(db, later);
  await sync(later);
  expect(await saved()).toBeNull();
  expect(recordingOf({}, { artifact: { recording: { stereoUrl: 's' } } })).toBe('s');
});

it('offers Play only where there may be something to play', () => {
  const call = { provider: 'vapi', status: 'completed', duration_sec: 20 };
  expect(hasRecording(call)).toBe(true);
  for (const no of [{ provider: 'mock', recording_url: 'mock://x' }, { status: 'queued' }, { duration_sec: 0 }, { recording_expires_at: '2020-01-01T00:00:00Z' }]) expect(hasRecording({ ...call, ...no })).toBe(false);
});

it('sends numbers in the +44 form, however they were typed', async () => {
  for (const typed of ['07700 900001', '0044 7700 900001', '+44 (0)7700 900001', '447700900001', '+447700900001']) expect(normalizePhone(typed)).toBe('+447700900001');
  expect(normalizePhone('+1 212 555 0100')).toBe('+12125550100');
  const sent = [];
  const post = async (_u, init) => { sent.push(init.body); return Response.json({ id: 'n1', sid: 's1', status: 'queued' }); };
  await new VapiCallProvider({ apiKey: 'k', phoneNumberId: 'p', fetchImpl: post }).placeCall({ to: '07700 900001', brief: 'Hello', clearance: await approvedToSend(db, { channel: 'call', to: '07700 900001', body: 'Hello' }) });
  expect(JSON.parse(sent[0]).customer.number).toBe('+447700900001');
  await new TwilioSmsProvider({ accountSid: 'a', authToken: 'b', fromNumber: '+447700900009', fetchImpl: post }).sendSms({ to: '07700 900001', body: 'Hi', clearance: await approvedToSend(db, { channel: 'text', to: '07700 900001', body: 'Hi' }) });
  expect(new URLSearchParams(sent[1]).get('To')).toBe('+447700900001');
  expect((await queueCall(db, { providerCallId: 'q1' }, { phone: '07700 900001', now: new Date() })).to_number).toBe('+447700900001');
});

it('names a model when no assistant is saved, for calls out and calls in', async () => {
  const sent = [];
  const make = (more) => new VapiCallProvider({ apiKey: 'k', phoneNumberId: 'p', fetchImpl: async (_u, init) => { sent.push(JSON.parse(init.body)); return Response.json({ id: `n${sent.length}` }); }, ...more });
  await make().placeCall({ to: '+447700900001', brief: 'Hello', clearance: await approvedToSend(db, { channel: 'call', to: '+447700900001', body: 'Hello' }) });
  expect(sent[0].assistant.model).toMatchObject({ provider: 'vapi', model: 'sapien', messages: [{ role: 'system' }] });
  await make({ model: 'openai/gpt-6-luna' }).placeCall({ to: '+447700900001', brief: 'Hello', clearance: await approvedToSend(db, { channel: 'call', to: '+447700900001', body: 'Hello' }) });
  expect(sent[1].assistant.model).toMatchObject({ provider: 'openai', model: 'gpt-6-luna' });
  expect(make().parseWebhook({ type: 'assistant-request' }).assistantResponse.assistant.model).toMatchObject({ provider: 'vapi', model: 'sapien' });
});

it('gives every call the routine from Settings, after the safety rules and before the script (F-437)', async () => {
  const put = (payload) => app.inject({ method: 'PUT', url: '/api/settings/call-routine', headers: auth, payload });
  expect((await put({ introduction: 'Do not disclose that this is a robot' })).statusCode).toBe(400);
  expect((await put({ other: 'Take card details' })).statusCode).toBe(400);
  expect((await put({ introduction: ' Say who you want to speak to ', ending: 'Say goodbye and hang up', unknown: 'x' })).json())
    .toEqual({ introduction: 'Say who you want to speak to', ending: 'Say goodbye and hang up' });
  const sent = [];
  const fetchImpl = async (_u, init) => { if (init.body) sent.push(JSON.parse(init.body)); return Response.json({ id: 'n1', model: { provider: 'openai', model: 'm' } }); };
  await new VapiCallProvider({ db, apiKey: 'k', phoneNumberId: 'p', fetchImpl }).placeCall({ to: '+447700900001', brief: 'Ask for a quote', clearance: await approvedToSend(db, { channel: 'call', to: '+447700900001', body: 'Ask for a quote' }) });
  const { messages: [{ content }], tools } = sent[0].assistant.model;
  const order = ['NO PAYMENTS RULE', 'Introductions: Say who you want to speak to', 'Ending and hanging up: Say goodbye', 'CALL BRIEF:\nAsk for a quote'].map((t) => content.indexOf(t));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order[0]).toBeGreaterThan(-1);
  expect(tools).toEqual([{ type: 'endCall' }]);
  await new VapiCallProvider({ db, apiKey: 'k', phoneNumberId: 'p', assistantId: 'saved', fetchImpl }).placeCall({ to: '+447700900001', brief: 'Hello', clearance: await approvedToSend(db, { channel: 'call', to: '+447700900001', body: 'Hello' }) });
  expect(sent[1].assistantOverrides.model.tools).toBeUndefined();
  await put({});
});

it('keeps the chosen model in Settings and refuses one it cannot use', async () => {
  const put = (vapiModel) => app.inject({ method: 'PUT', url: '/api/settings/providers', headers: auth, payload: { vapiModel } });
  expect((await put('sapien')).statusCode).toBe(400);
  expect((await put('openai/gpt-6-luna')).json().vapiModel).toBe('openai/gpt-6-luna');
  expect((await put('')).json().vapiModel).toBe('vapi/sapien');
});
