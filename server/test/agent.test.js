// Approval queue, AI spending cap and token log, Home Assistant notify, document search and ask.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { homeAssistantNotifier } from '../src/domain/approvals.js';
import { saveMessageApproval } from '../src/domain/sendGate.js';

const TOKEN = 'automation-token';
let db;
let app;
const notified = [];
const aiCalls = [];
const fakeAi = async (url, init) => {
  aiCalls.push({ url, body: JSON.parse(init.body) });
  return {
    ok: true, status: 200,
    json: async () => ({ usage: { prompt_tokens: 1000, completion_tokens: 200 }, choices: [{ message: { content: JSON.stringify({ answer: 'The gas safety certificate expires on 3 March 2027.', sources: [1] }) } }] }),
  };
};
const call = async (method, url, payload, headers = {}) => {
  const res = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${TOKEN}`, 'x-actor': 'hermes', ...headers } });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

async function pdf(lines) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const f = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((l, i) => page.drawText(l, { x: 40, y: 800 - i * 16, size: 10, font: f }));
  return Buffer.from(await doc.save());
}
async function upload(recordType, recordId, filename, bytes, mime = 'application/pdf') {
  const boundary = '----t';
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`),
    bytes, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await app.inject({ method: 'POST', url: `/api/attachments/${recordType}/${recordId}`, payload: body, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': `multipart/form-data; boundary=${boundary}` } });
  return JSON.parse(res.body);
}

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({
    db, apiToken: TOKEN, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, fetchImpl: fakeAi,
    agent: { notify: async (a) => { notified.push(a.id); return true; }, askAi: { url: 'https://ai.example/v1', model: 'paid-model', key: 'k' }, approvalToken: 'phone-secret' },
  });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('approval queue', () => {
  it('takes a proposal, notifies, and needs a person (or the phone callback) to approve', async () => {
    const created = await call('POST', '/api/approvals', { kind: 'email', title: 'Ask the agent for the EICR at 12 Sample Street', payload: { to: 'agent@example.com', subject: 'EICR', body: 'Hello' }, executor: 'n8n' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'pending', requested_by: 'hermes', kind: 'email' });
    expect(notified).toContain(created.body.id);
    const id = created.body.id;

    // The assistant cannot approve its own proposal with the automation token.
    expect((await call('POST', `/api/approvals/${id}/decide`, { decision: 'approve' })).status).toBe(403);
    // Home Assistant's callback carries the approval token too.
    const phone = (body) => call('POST', `/api/approvals/${id}/decide`, { decision: 'approve', ...body }, { 'x-actor': 'home-assistant', 'x-approval-token': 'phone-secret' });
    expect((await phone()).status).toBe(403); // it approves messages only once that is switched on
    await saveMessageApproval(db, { places: { links: true } }, { actor: 'owner' });
    expect((await phone({ payload: { to: 'agent@example.com', subject: 'EICR please', body: 'Hello' } })).status).toBe(409); // and not with other words
    const ok = await phone();
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'approved', decided_by: 'home-assistant (phone)' });
    expect(ok.body.payload.subject).toBe('EICR');
    expect((await call('POST', `/api/approvals/${id}/decide`, { decision: 'reject' }, { 'x-approval-token': 'phone-secret' })).status).toBe(409);

    const queue = await call('GET', '/api/approvals?status=approved&executor=n8n');
    expect(queue.body.map((a) => a.id)).toEqual([id]);
    const done = await call('POST', `/api/approvals/${id}/complete`, { ok: true, result: { messageId: 'x1' } });
    expect(done.body).toMatchObject({ status: 'done', result: { messageId: 'x1' } });
    expect((await call('POST', '/api/approvals', { title: '' })).status).toBe(400);
  });

  it('builds a Home Assistant notification with approve and reject buttons', async () => {
    const sent = [];
    const n = homeAssistantNotifier({ url: 'http://ha.local:8123/', token: 't', service: 'mobile_app_phone', fetchImpl: async (u, init) => { sent.push({ u, init }); return { ok: true }; } });
    expect(await n({ id: 'a1', title: 'Pay the plumber £180', summary: null })).toBe(true);
    expect(sent[0].u).toBe('http://ha.local:8123/api/services/notify/mobile_app_phone');
    const body = JSON.parse(sent[0].init.body);
    expect(body.data.actions.map((x) => x.action)).toEqual(['PROPERTY_OS_APPROVE_a1', 'PROPERTY_OS_REJECT_a1']);
    expect(homeAssistantNotifier({ url: '', token: '', service: '' })).toBeNull();
  });
});

describe('AI budget', () => {
  it('logs usage, prices it, and reports against the cap', async () => {
    await call('PUT', '/api/config/settings/ai_budget', { value: { monthlyCapGbp: 1, warnAtPercent: 80, pricesPerMillionTokensGbp: { default: { in: 0, out: 0 }, 'paid-model': { in: 400, out: 1000 } } } });
    const logged = await call('POST', '/api/ai/usage', { job: 'overnight-drafts', model: 'free-model', promptTokens: 50000, completionTokens: 5000 });
    expect(logged.status).toBe(201);
    expect(logged.body.cost_gbp).toBe(0);
    await call('POST', '/api/ai/usage', { job: 'judgement', model: 'paid-model', costGbp: 0.5 });
    const b = await call('GET', '/api/ai/budget');
    expect(b.body).toMatchObject({ cap: 1, spent: 0.5, remaining: 0.5, warn: false, over: false });
    expect((await call('GET', '/api/ai/allowance?estimateGbp=0.6')).body.allowed).toBe(false);
    expect((await call('GET', '/api/ai/allowance?estimateGbp=0')).body.allowed).toBe(true);
  });
});

describe('ask your documents', () => {
  it('indexes uploaded PDFs, searches them, and answers with sources', async () => {
    const e = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
    const p = (await call('POST', '/api/properties', { entity_id: e.id, name: '12 Sample Street' })).body;
    const saved = await upload('property', p.id, 'gas-safety-2026.pdf', await pdf(['Landlord Gas Safety Record', 'Property: 12 Sample Street', 'Next inspection due by 03/03/2027', 'Boiler: Sample Combi 30']));
    expect(saved[0]).toMatchObject({ text_status: 'ok' });
    expect(saved[0].search).toBeUndefined();
    await upload('property', p.id, 'notes.txt', Buffer.from('Insurance renews in June with Sample Insure.'), 'text/plain');

    const s = await call('GET', '/api/documents/search?q=boiler');
    expect(s.body).toHaveLength(1);
    expect(s.body[0]).toMatchObject({ filename: 'gas-safety-2026.pdf', record_type: 'property', record_id: p.id });
    expect(s.body[0].passages[0]).toMatch(/Boiler/);

    const before = aiCalls.length;
    const denied = await call('POST', '/api/documents/ask', { question: 'When is the gas safety inspection due?' });
    expect(denied.status).toBe(429);
    expect(aiCalls.length).toBe(before);
    const prices = { 'paid-model': { in: 400, out: 1000 } };
    await call('PUT', '/api/config/settings/ai_budget', { value: { monthlyCapGbp: 10, pricesPerMillionTokensGbp: prices } });
    const a = await call('POST', '/api/documents/ask', { question: 'When is the gas safety inspection due?' });
    expect(a.body.mode).toBe('ai');
    expect(a.body.answer).toMatch(/3 March 2027/);
    expect(a.body.sources[0]).toMatchObject({ filename: 'gas-safety-2026.pdf', used: true });
    expect(aiCalls.length).toBe(before + 1);
    expect(aiCalls.at(-1).body.messages[1].content).toMatch(/Next inspection due by 03\/03\/2027/);

    // Settle £0.60 of actual usage, then restore the original cap.
    await call('PUT', '/api/config/settings/ai_budget', { value: { monthlyCapGbp: 1, pricesPerMillionTokensGbp: prices } });
    const b = await call('GET', '/api/ai/budget');
    expect(b.body.spent).toBeCloseTo(1.1, 4);
    expect(b.body.over).toBe(true);
    const capped = await call('POST', '/api/documents/ask', { question: 'When is the gas safety inspection due?' });
    expect(capped.status).toBe(429);
    const plain = await call('POST', '/api/documents/ask', { question: 'When is the gas safety inspection due?', useAi: false });
    expect(plain.body).toMatchObject({ mode: 'search', answer: null });
    expect(plain.body.sources.length).toBeGreaterThan(0);
  });
});
it('groups five recent attachments per section before filtering by name or record', async () => {
  const p = (await call('GET','/api/properties')).body[0];
  for (let i=1; i<=7; i++) await upload('property',p.id,'example-'+i+'.txt',Buffer.from('Example'), 'text/plain');
  const c=(await call('POST','/api/contacts',{name:'Example Fitter',kind:'Other'})).body;
  await upload('contact', c.id, 'fitting.txt', Buffer.from('Quote'), 'text/plain');
  const latest = (await call('GET','/api/documents/library')).body;
  expect(latest.filter((x)=>x.record_type==='property')).toHaveLength(5);
  expect(latest.find((x)=>x.record_type==='contact')).toMatchObject({label:c.name});
  expect(latest[0].text_content).toBeUndefined();
  const results=(await call('GET','/api/documents/library?type=property&q=example-')).body;
  expect(results).toHaveLength(7);
  expect(results[0].total).toBe(7);
  expect((await call('GET','/api/documents/library?type=contact&q=Fitter')).body).toHaveLength(1);
  expect((await call('GET','/api/documents/library?type=all')).status).toBe(400);
});

it('holds the available budget across concurrent JSON requests, then settles usage', async () => {
  const { chatJson } = await import('../src/domain/ai.js');
  await call('PUT', '/api/config/settings/ai_budget', { value: { monthlyCapGbp: 10, pricesPerMillionTokensGbp: { simultaneous: { in: 0, out: 6000 } } } });
  let release, started;
  const pending = new Promise((r) => { release = r; });
  const active = new Promise((r) => { started = r; });
  const options = { db, job: 'sample', ai: { url: 'https://example.test', model: 'simultaneous' },
    system: 'Test', user: 'Answer', maxTokens: 1000, fetchImpl: async (...args) => {
      started(); await pending; return fakeAi(...args);
    } };
  const first = chatJson(options);
  await active;
  try { await expect(chatJson({ ...options, fetchImpl: fakeAi })).rejects.toThrow('Monthly AI cap'); }
  finally { release(); await first; }
  expect((await db.query('SELECT * FROM ai_reservations')).rows).toHaveLength(0);
});
