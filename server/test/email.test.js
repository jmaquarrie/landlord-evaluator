// Email section: intake from listed domains, contacts, filing documents, money lines, AI drafts
// that learn, sending through the approval queue; scoped document search.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { draftPrompt, ruleFor } from '../src/domain/email.js';

const ENV = { HERMES_URL: 'http://hermes.test:8642', HERMES_KEY: 'hk' };
let db;
let app;
const asked = [];
const fakeFetch = async (url, init = {}) => {
  if (String(url) === 'http://hermes.test:8642/v1/chat/completions') {
    const body = JSON.parse(init.body);
    asked.push(body);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Thanks, please send the gas certificate.' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { headers: { 'content-type': 'application/json' } });
  }
  return new Response('not found', { status: 404 });
};
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const b64 = (s) => Buffer.from(s).toString('base64');
let property;

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, fetchImpl: fakeFetch, agent: { notify: null, askAi: null, env: ENV } });
  const entity = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
  property = (await call('POST', '/api/properties', { entity_id: entity.id, name: '12 Sample Street', postcode: 'AB1 2CD' })).body;
  await call('PUT', '/api/config/settings/hermes_chat', { value: { connections: [], agent: 'env::landlord', historyMessages: 20 } });
  const s = (await call('GET', '/api/config/settings')).body.email;
  await call('PUT', '/api/config/settings/email', { value: { ...s, domains: [{ domain: 'agent.example', type: 'Letting agent' }, { domain: 'gas.example', type: 'Gas engineer', autoDraft: false }] } });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('Email intake', () => {
  it('matches domains and subdomains only', () => {
    const s = { domains: [{ domain: 'agent.example', type: 'Letting agent' }] };
    expect(ruleFor(s, 'a@agent.example')?.type).toBe('Letting agent');
    expect(ruleFor(s, 'a@mail.agent.example')?.type).toBe('Letting agent');
    expect(ruleFor(s, 'a@notagent.example')).toBe(null);
  });

  it('ignores other domains and takes each message once', async () => {
    expect((await call('POST', '/api/email/intake', { message_id: 'm0', from: 'x@other.example', subject: 'Hi' })).body.ignored).toBe(true);
  });

  let email;
  it('files the email, adds contacts, guesses the property, proposes documents, money lines and a reply', async () => {
    const r = await call('POST', '/api/email/intake', {
      message_id: 'm1', from: 'Jane Lettings <jane@agent.example>', cc: ['bob@agent.example'], subject: 'Boiler at 12 Sample Street',
      text: 'Hi, the boiler at 12 Sample Street AB1 2CD was serviced. Invoice attached.', date: '2026-12-10T09:00:00Z',
      attachments: [{ filename: 'invoice.txt', content_type: 'text/plain', data_base64: b64('Boiler service invoice £90') }],
      money_lines: [{ amount: -90, category: 'Repairs', description: 'Boiler service' }],
    });
    expect(r.status).toBe(201);
    email = r.body;
    expect(email.property_id).toBe(property.id);
    expect(email.contact_added).toBe(true);
    expect(email.proposed).toHaveLength(2);
    expect(email.draft_id).toBeTruthy();
    const contacts = (await call('GET', '/api/contacts')).body;
    expect(contacts.map((c) => c.email).sort()).toEqual(['bob@agent.example', 'jane@agent.example']);
    expect(contacts.find((c) => c.email === 'jane@agent.example')).toMatchObject({ name: 'Jane Lettings', kind: 'Letting agent' });
    expect((await call('POST', '/api/email/intake', { message_id: 'm1', from: 'jane@agent.example' })).body.duplicate).toBe(true);
    const list = (await call('GET', '/api/email?status=open')).body;
    expect(list[0]).toMatchObject({ subject: 'Boiler at 12 Sample Street', files: 1, draft_status: 'proposed', property_name: '12 Sample Street' });
  });

  it('files the document and adds the money line once approved', async () => {
    const pending = (await call('GET', '/api/approvals?status=pending')).body;
    const file = pending.find((a) => a.payload.action === 'file_document');
    const lines = pending.find((a) => a.payload.action === 'add_lines');
    expect((await call('POST', `/api/approvals/${file.id}/decide`, { decision: 'approve' })).body.status).toBe('done');
    expect((await call('GET', `/api/attachments/property/${property.id}`)).body.map((a) => a.filename)).toEqual(['invoice.txt']);
    expect((await call('POST', `/api/approvals/${lines.id}/decide`, { decision: 'approve' })).body.status).toBe('done');
    const ledger = (await call('GET', `/api/ledger?property_id=${property.id}`)).body;
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].amount)).toBe(-90);
  });

  it('searches inside one property\'s documents', async () => {
    const hits = (await call('GET', `/api/documents/search?q=boiler&record_type=property&record_id=${property.id}`)).body;
    expect(hits.map((h) => h.filename)).toEqual(['invoice.txt']);
    expect((await call('GET', '/api/documents/search?q=boiler&record_type=property&record_id=nope')).body).toEqual([]);
  });

  it('sends an edited draft through the queue, and learns from the edit', async () => {
    const detail = (await call('GET', `/api/email/${email.id}`)).body;
    const draft = detail.drafts[0];
    expect(draft).toMatchObject({ status: 'proposed', body: 'Thanks, please send the gas certificate.' });
    const sent = (await call('POST', `/api/email/drafts/${draft.id}/send`, { body: 'Thanks Jane, please send the gas certificate. Josh' })).body;
    expect(sent.status).toBe('queued');
    const out = (await call('GET', '/api/approvals?status=approved&executor=hermes')).body;
    expect(out[0].payload).toMatchObject({ action: 'send_email', to: ['jane@agent.example'], subject: 'Re: Boiler at 12 Sample Street', inReplyTo: 'm1' });
    await call('POST', `/api/approvals/${out[0].id}/complete`, { ok: true });
    expect((await call('GET', `/api/email/${email.id}`)).body.drafts[0].status).toBe('sent');
    const p = await draftPrompt(db, email.id);
    expect(p.system).toContain('The owner changed it to');
    expect(p.system).toContain('Thanks Jane');
  });

  it('drafts on request, and remembers why a draft was rejected', async () => {
    const d = (await call('POST', `/api/email/${email.id}/drafts`, { instruction: 'Ask when they can visit' })).body;
    expect(d.status).toBe('draft');
    expect(asked.at(-1).messages[1].content).toContain('Ask when they can visit');
    await call('POST', `/api/email/drafts/${d.id}/reject`, { feedback: 'Too formal' });
    expect((await draftPrompt(db, email.id)).system).toContain('Too formal');
  });

  it('skips auto drafts where the domain says so', async () => {
    const r = (await call('POST', '/api/email/intake', { message_id: 'm2', from: 'sam@gas.example', subject: 'Certificate', text: 'Done.' })).body;
    expect(r.draft_id).toBe(null);
    expect((await call('GET', '/api/email/senders')).body.map((s) => s.from_address)).toContain('sam@gas.example');
  });
});
