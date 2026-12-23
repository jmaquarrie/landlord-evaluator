// Approved emails on their way out: collected once, seen when stuck (F-378).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let app;
const call = async (method, url, payload, headers) => {
  const res = await app.inject({ method, url, payload, headers });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const FIRST = 'first@example.test';
const SECOND = 'second@example.test';
const settings = (value) => call('PUT', '/api/config/settings/email', { value: { accounts: [{ address: FIRST }, { address: SECOND }], ...value } });
const claim = async (mailbox) => (await call('POST', '/api/email/outbox/claim', { mailbox })).body.emails;
async function approved(subject, mailbox = null) {
  const a = (await call('POST', '/api/approvals', { kind: 'email', title: `Email ${subject}`, executor: 'hermes', payload: { action: 'send_email', to: ['jane@example.test'], subject, body: 'Hello', mailbox } })).body;
  await call('POST', `/api/approvals/${a.id}/decide`, { decision: 'approve' });
  return a.id;
}
const age = (id, column, minutes) => db.query(`UPDATE approvals SET ${column} = now() - make_interval(mins => $2) WHERE id = $1`, [id, minutes]);

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null });
});
afterAll(async () => { await app.close(); await db.close(); });

describe('outbox', () => {
  it('says so when nobody collects an approved email', async () => {
    await settings({ sendVia: 'hermes' });
    const id = await approved('Viewing');
    expect((await call('GET', '/api/email/outbox')).body.waiting).toMatchObject([{ id, late: false }]);
    const today = async () => (await call('GET', '/api/today')).body.items.filter((i) => i.type === 'email_unsent');
    expect(await today()).toEqual([]);
    await age(id, 'decided_at', 20);
    expect((await call('GET', '/api/email/outbox')).body.waiting[0].why).toMatch(/Hermes has not collected it/);
    expect(await today()).toMatchObject([{ title: 'Email not sent · jane@example.test', alert: true }]);
    // n8n gets nothing while Hermes is the chosen sender, so one email can't go twice.
    expect((await call('POST', '/api/email/outbox/claim', {})).status).toBe(409);
    await call('POST', `/api/approvals/${id}/complete`, { ok: false, result: { error: 'Cancelled before it was sent' } });
    expect(await today()).toEqual([]);
  });

  it('hands each email to n8n once, from the right mailbox', async () => {
    await settings({ sendVia: 'n8n' });
    const one = await approved('One');
    const two = await approved('Two', SECOND);
    expect(await claim(SECOND)).toMatchObject([{ approval_id: two, from: SECOND, to: 'jane@example.test', subject: 'Two', body: 'Hello' }]);
    expect(await claim('')).toMatchObject([{ approval_id: one, from: FIRST }]);
    expect(await claim('')).toEqual([]);
    expect((await call('GET', '/api/approvals?status=approved&executor=hermes')).body).toEqual([]);
    await call('POST', `/api/approvals/${one}/complete`, { ok: true, result: { sent: true, mailbox: FIRST, rfcMessageId: '<1@example.test>' } });
    expect((await call('GET', '/api/email/outbox')).body.last_sent_at).toBeTruthy();

    // Collected but never reported: it may have gone, so only the owner can offer it again.
    await age(two, 'claimed_at', 20);
    expect((await call('GET', '/api/email/outbox')).body.waiting).toMatchObject([{ id: two, late: true, why: expect.stringMatching(/Check your Sent folder/) }]);
    expect(await claim('')).toEqual([]);
    await call('POST', `/api/email/outbox/${two}/send-again`);
    expect(await claim('')).toMatchObject([{ approval_id: two }]);
    await call('POST', `/api/approvals/${two}/complete`, { ok: true });
    expect((await call('POST', `/api/email/outbox/${two}/send-again`)).status).toBe(400);
  });

  it('does not send an old approval when a sender is first connected', async () => {
    const id = await approved('Last week');
    await age(id, 'decided_at', 60 * 24 * 5);
    expect(await claim('')).toEqual([]);
    await call('POST', `/api/email/outbox/${id}/send-again`);
    expect(await claim('')).toMatchObject([{ approval_id: id }]);
  });

  it('sends an email reply again', async () => {
    const { rows: [mail] } = await db.query("INSERT INTO emails (id, message_id, from_address, subject, received_at) VALUES ('m1', '<m1@example.test>', 'jane@example.test', 'Boiler', now()) RETURNING id");
    const a = (await call('POST', '/api/approvals', { kind: 'email', title: 'Reply', executor: 'hermes', record_type: 'email', record_id: mail.id, payload: { action: 'send_email', email_id: mail.id, to: ['jane@example.test'], subject: 'Re: Boiler', body: 'Hello' } })).body;
    await call('POST', `/api/approvals/${a.id}/decide`, { decision: 'approve' });
    await call('POST', `/api/approvals/${a.id}/complete`, { ok: false, result: { error: 'Mailbox refused it' } });
    expect((await call('POST', `/api/email/outbox/${a.id}/send-again`)).status).toBe(200);
  });

  it('ships a workflow that only joins nodes that exist', () => {
    const w = JSON.parse(readFileSync(new URL('../../connectors/hermes-workshop/n8n-email-send.json', import.meta.url)));
    const names = new Set(w.nodes.map((n) => n.name));
    for (const [from, { main }] of Object.entries(w.connections)) for (const t of [{ node: from }, ...main.flat()]) expect(names.has(t.node)).toBe(true);
    expect(w.nodes.find((n) => n.name === 'Send email').parameters.options.appendAttribution).toBe(false);
  });
});
