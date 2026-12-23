// Replying to the agent after a viewing: AI words the email, the owner's figures stay the owner's.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';

const MAILBOX = 'landlord@owner.test';
const AGENT = 'sam@agents.test';
let db; let app; let says; let contact; let viewing;
const asked = [];
const fetchImpl = async (url, init = {}) => {
  if (!String(url).endsWith('/chat/completions')) return new Response('no', { status: 404 });
  asked.push(JSON.parse(init.body).messages);
  return new Response(JSON.stringify({ choices: [{ message: { content: says } }] }), { headers: { 'content-type': 'application/json' } });
};
const call = async (method, url, payload) => {
  const r = await app.inject({ method, url, payload });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
const write = (body) => call('POST', `/api/viewings/${viewing.id}/reply/write`, body);

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, fetchImpl, agent: { notify: null, askAi: null, env: { HERMES_URL: 'http://hermes.test:8642', HERMES_KEY: 'hk' } } });
  await call('PUT', '/api/config/settings/hermes_chat', { value: { connections: [], agent: 'env::landlord', historyMessages: 20 } });
  await call('PUT', '/api/config/settings/email', { value: { ownAddresses: [MAILBOX], sendVia: 'hermes', signature: 'Sample Owner' } });
  contact = (await call('POST', '/api/contacts', { name: 'Sam Agent', email: AGENT })).body;
  viewing = (await call('POST', '/api/viewings', { title: '12 Sample Street', address: '12 Sample Street', scheduled_for: '2026-12-22T10:00:00Z', contact_id: contact.id, notes: 'Would go to 101000' })).body;
});
afterAll(() => app.close());

it('words an offer without telling the model anything private, and saves or sends nothing', async () => {
  says = 'Hi Sam,\n\nThank you. I would like to offer £95,000.\n\nSample Owner';
  const r = await write({ kind: 'offer', offer: 95000, repairs: ['Roof'] });
  expect(r).toMatchObject({ status: 200, body: { body: says } });
  const sent = JSON.stringify(asked.at(-1));
  expect(sent).toContain('£95,000');
  expect(sent).toContain('Roof');
  expect(sent).not.toContain('101000');
  expect((await db.query('SELECT count(*)::int AS n FROM approvals')).rows[0].n).toBe(0);
});

it('refuses AI wording with the wrong money in it', async () => {
  says = 'I offer £95,000 but could go to £99,000.';
  expect((await write({ kind: 'offer', offer: 95000 })).body.error).toContain('£99,000');
  says = 'I would like to make an offer.';
  expect((await write({ kind: 'offer', offer: 95000 })).status).toBe(400);
  says = 'Not for me at £95,000.';
  expect((await write({ kind: 'decline', offer: 95000 })).status).toBe(400);
  expect((await write({ kind: 'offer' })).status).toBe(400);
  expect((await write({ kind: 'nonsense' })).status).toBe(400);
});

it('answers in the conversation the viewing came from, only to the person who wrote it', async () => {
  const add = (id, from) => db.query("INSERT INTO emails (id, message_id, from_address, subject, direction, received_at) VALUES ($1, $2, $3, 'Viewing', 'in', now())", [id, `<${id}@mail>`, from]);
  await add('theirs', AGENT);
  await add('other', 'someone@else.test');
  await db.query("INSERT INTO record_emails (record_type, record_id, email_id) VALUES ('viewings', $1, 'theirs')", [viewing.id]);
  const info = (await call('GET', `/api/viewings/${viewing.id}/reply`)).body;
  expect(info).toMatchObject({ mailboxes: [MAILBOX], signature: 'Sample Owner', emails: [{ id: 'theirs', from_address: AGENT }] });
  const send = (emailId) => call('POST', '/api/email/compose', { mailbox: MAILBOX, to: AGENT, contactId: contact.id, subject: 'Re: Viewing', body: 'Thanks', emailId });
  expect((await send('other')).status).toBe(400);
  const sent = await send('theirs');
  expect((await db.query('SELECT payload FROM approvals WHERE id = $1', [sent.body.id])).rows[0].payload).toMatchObject({ emailId: 'theirs', inReplyTo: '<theirs@mail>', to: [AGENT] });
});
