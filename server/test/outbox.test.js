// Approved emails on their way out: collected once, seen when stuck (F-378).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { startRun, tickScheduler } from '../src/domain/recipes/engine.js';
import { createProviders, HermesEmailProvider } from '../src/domain/recipes/providers.js';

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
    expect(await today()).toEqual([]); // Hermes looks every 15 minutes, so this is not late yet
    await age(id, 'decided_at', 40);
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
    expect(await claim(SECOND)).toMatchObject([{ approval_id: two, from: SECOND, to: 'jane@example.test', subject: 'Two', body: expect.stringMatching(/^Hello\n\nRef: NOS-[0-9A-F]{10}$/) }]);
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

  it('puts a code on every email sent, and always imports a reply that quotes it', async () => {
    const other = { sendVia: 'n8n', ignoreDomains: ['example.test'] };
    await settings(other);
    const id = await approved('Coded', FIRST);
    const [mail] = await claim(FIRST);
    const code = mail.body.match(/NOS-[0-9A-F]{10}/)[0];
    expect((await call('GET', '/api/approvals?status=approved')).body.find((a) => a.id === id).payload.body).toBe('Hello');
    await call('POST', `/api/approvals/${id}/complete`, { ok: true, result: { sent: true, mailbox: FIRST, threadId: 'coded-thread', rfcMessageId: '<coded@example.test>' } });
    // A new person, a new conversation and a domain that is never imported: only the code links it.
    const reply = (messageId, text, extra) => call('POST', '/api/email/n8n-ingest', { from: 'colleague@example.test', subject: 'Hello', messageId, mailbox: FIRST, bodyText: text, ...extra });
    expect((await reply('c1', 'Thanks', { checkOnly: true })).body.ignored).toBe(true);
    expect((await reply('c2', 'Thanks\n> Ref: NOS-0123456789', { checkOnly: true })).body.ignored).toBe(true);
    expect((await reply('c3', `Thanks\n> Hello\n> Ref: ${code}`, { checkOnly: true })).body).toMatchObject({ relevant: true, matched_by: ['reply_code'] });
    const stored = await reply('c3', `Thanks\n> Hello\n> Ref: ${code}`);
    expect(stored.status).toBe(201);
    expect((await call('GET', `/api/email/${stored.body.id}`)).body.email).toMatchObject({ direction: 'in', thread_ref: 'coded-thread', following: true });
    const elsewhere = await reply('c4', `Ref: ${code}`, { mailbox: SECOND, threadRef: 'theirs' });
    expect((await call('GET', `/api/email/${elsewhere.body.id}`)).body.email.thread_ref).toBe('theirs');
    expect((await reply('c5', `Ref: ${code}`, { labelIds: ['SPAM'] })).body.ignored).toBe(true);

    // Hermes gets the code too, and the owner can turn it off.
    await settings({ sendVia: 'hermes' });
    const hermes = await approved('By Hermes');
    const offered = async () => (await call('GET', '/api/approvals?status=approved&executor=hermes')).body.find((a) => a.id === hermes).payload.body;
    expect(await offered()).toMatch(/^Hello\n\nRef: NOS-/);
    await settings({ sendVia: 'hermes', replyCode: false });
    expect(await offered()).toBe('Hello');
    await call('POST', `/api/approvals/${hermes}/complete`, { ok: true });
    await settings({ sendVia: 'n8n' });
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

  it('offers an email to one sender only', async () => {
    const id = await approved('Only once');
    const hermes = async () => (await call('GET', '/api/approvals?status=approved&executor=hermes')).body.map((a) => a.id);
    await settings({ sendVia: 'hermes' });
    expect(await hermes()).toContain(id);
    await db.query("UPDATE approvals SET executor = 'hermes' WHERE id = $1", [id]);
    await settings({ sendVia: 'n8n' });
    expect(await hermes()).toEqual([]);
    expect((await claim('')).filter((m) => m.approval_id === id)).toHaveLength(1);
    expect((await claim('')).filter((m) => m.approval_id === id)).toHaveLength(0);
  });

  it('sends a recipe email from the account it names, then matches the reply without a Gmail thread', async () => {
    await call('PUT', '/api/config/settings/email', { value: { sendVia: 'n8n', accounts: [{ address: FIRST, label: 'Work' }, { address: SECOND, label: 'Personal' }] } });
    const steps = [
      { id: 'ask', name: 'Ask', type: 'email.send', config: { account: 'personal', to: 'jane@example.test', subject: 'Pick a number', body: 'Hello' }, next: 'wait' },
      { id: 'wait', name: 'Wait', type: 'wait.event', config: { kind: 'email.reply', timeoutDays: 2, matchThreadsFrom: 'ask' }, next: { onSuccess: '__end__', onTimeout: '__end__' } },
    ];
    const recipe = (await call('POST', '/api/recipes', { name: 'Number quiz', trigger: { kind: 'manual' }, inputs: [], steps, enabled: true })).body;
    const run = await startRun(db, recipe.id, { inputs: { email: 'jane@example.test' } });
    const providers = await createProviders({ db, env: { HERMES_API_URL: 'http://hermes.test' }, dryRun: false });
    providers.email = new HermesEmailProvider({ db });
    let now = Date.now();
    const tick = () => tickScheduler(db, { providers, now: new Date(now += 61000) });
    const step = async (name) => (await db.query('SELECT * FROM recipe_step_runs WHERE run_id = $1 AND step_id = $2', [run.id, name])).rows[0];
    await tick();
    await tick();
    expect(await step('ask')).toMatchObject({ status: 'pending', error: 'Waiting for you to approve this email.' });
    const { rows: [a] } = await db.query("SELECT id FROM approvals WHERE record_id = $1 AND kind = 'email'", [run.id]);
    await call('POST', `/api/approvals/${a.id}/decide`, { decision: 'approve' });
    expect((await db.query('SELECT payload FROM approvals WHERE id = $1', [a.id])).rows[0].payload.mailbox).toBe(SECOND);
    expect(await claim('')).toMatchObject([{ approval_id: a.id, from: SECOND }]);
    await call('POST', `/api/approvals/${a.id}/complete`, { ok: true, result: { sent: true, mailbox: SECOND, rfcMessageId: '<real@example.test>' } });
    await tick();
    await tick();
    expect(await step('ask')).toMatchObject({ status: 'succeeded', output: { messageId: '<real@example.test>', mailbox: SECOND } });
    expect(await step('wait')).toMatchObject({ status: 'waiting' });
    const reply = await call('POST', '/api/email/n8n-ingest', { mailbox: SECOND, messageId: '<reply@example.test>', from: 'jane@example.test', subject: 'Re: Pick a number', text: '7', threadRef: '<real@example.test>', inReplyTo: '<real@example.test>', references: ['<real@example.test>'] });
    expect(reply.status).toBe(201);
    await tick();
    expect(await step('wait')).toMatchObject({ status: 'succeeded', output: { which: 'event' } });
    expect((await db.query("SELECT count(*)::int AS n FROM approvals WHERE record_id = $1 AND kind = 'email'", [run.id])).rows[0].n).toBe(1);
  });

  it('lets a Gmail account collect its own tagged addresses, not another account', async () => {
    await call('PUT', '/api/config/settings/email', { value: { sendVia: 'n8n', accounts: [{ address: 'first+lets@example.test' }, { address: SECOND }] } });
    const id = await approved('Tagged');
    expect((await claim(SECOND)).filter((m) => m.approval_id === id)).toHaveLength(0);
    expect((await claim(FIRST)).filter((m) => m.approval_id === id)).toHaveLength(1);
  });

  it('lets the owner pick the account while approving', async () => {
    await call('PUT', '/api/config/settings/email', { value: { sendVia: 'n8n', accounts: [{ address: FIRST }, { address: SECOND, label: 'Lets' }] } });
    const ask = async () => (await call('POST', '/api/approvals', { kind: 'email', title: 'x', executor: 'hermes', payload: { action: 'send_email', account: 'personal', to: ['jane@example.test'], subject: 'Hi', body: 'Hello' } })).body.id;
    const id = await ask();
    const { body: form } = await call('GET', `/api/approvals/${id}/form`);
    expect(form.outcomes[0].fields[0]).toMatchObject({ key: 'from', value: FIRST, options: [{ value: FIRST }, { value: SECOND, label: `Lets · ${SECOND}` }] });
    const act = (values) => call('POST', `/api/approvals/${id}/decide`, { decision: 'approve', form: { outcome: 'send', values } });
    expect((await act({ from: 'stranger@example.test' })).status).toBe(400);
    expect((await act({ from: SECOND })).body).toMatchObject({ status: 'approved', payload: { mailbox: SECOND } });
    expect((await claim(FIRST)).map((m) => m.approval_id)).not.toContain(id);
    expect((await claim(SECOND)).find((m) => m.approval_id === id)).toMatchObject({ from: SECOND });
  });

  it('writes a Gmail reply into its conversation, with accents intact', () => {
    const w = JSON.parse(readFileSync(new URL('../../connectors/hermes-workshop/n8n-gmail-send.json', import.meta.url)));
    const mails = [
      { from: FIRST, to: 'Agent, Ann <ann@example.test>, bob@example.test', subject: 'Re: Café £450\r\nBcc: x@example.test', body: 'Olá\nTwo', inReplyTo: '<parent@example.test>' },
      { from: FIRST, to: 'jane@example.test', subject: 'New', body: 'Hi' },
    ].map((json) => ({ json }));
    const code = w.nodes.find((n) => n.name === 'Write the email').parameters.jsCode;
    // eslint-disable-next-line no-new-func
    const [reply, fresh] = new Function('$', '$input', code)(() => ({ all: () => mails }), { all: () => mails.map(() => ({ json: { messages: [{ threadId: 't9' }] } })) });
    const mime = Buffer.from(reply.json.raw, 'base64url').toString();
    const [head, body] = mime.split('\r\n\r\n');
    expect(reply.json.threadId).toBe('t9');
    expect(head).toContain('In-Reply-To: <parent@example.test>\r\nReferences: <parent@example.test>');
    expect(head).toContain('To: ann@example.test,\r\n bob@example.test');
    expect(head).not.toMatch(/^Bcc:/m);
    expect(Buffer.from(head.match(/=\?UTF-8\?B\?(.+?)\?=/)[1], 'base64').toString()).toContain('Café £450');
    expect(Buffer.from(body, 'base64').toString()).toBe('Olá\r\nTwo');
    expect(fresh.json.threadId).toBeUndefined();
    expect(Buffer.from(fresh.json.raw, 'base64url').toString()).not.toContain('In-Reply-To');
  });

  it('sends the account\'s HTML signature beside the plain text (F-402)', async () => {
    const signature = '<table><tr><td><b>Sam Sample</b><script>x()</script></td></tr></table>';
    await call('PUT', '/api/config/settings/email', { value: { sendVia: 'n8n', signature: 'Thanks, Sam', accounts: [{ address: FIRST, signatureHtml: signature }, { address: SECOND }] } });
    expect((await call('GET', '/api/email/settings')).body.accounts[0].signatureHtml).toBe(signature);
    const signed = await approved('Signed', FIRST);
    const plain = await approved('Plain', SECOND);
    const mails = await claim('');
    expect(mails.find((m) => m.approval_id === plain).html).toBeUndefined();
    const mail = mails.find((m) => m.approval_id === signed);
    const ref = mail.body.match(/Ref: NOS-[0-9A-F]{10}$/)[0];
    expect(mail).toMatchObject({ body: `Hello\n\n${ref}`, html: expect.stringContaining('<div>Hello</div>\n<br>\n<div><table><tr><td><b>Sam Sample</b></td></tr></table></div>') });
    expect(mail.html).toContain(`>${ref}</div>`);

    const w = JSON.parse(readFileSync(new URL('../../connectors/hermes-workshop/n8n-gmail-send.json', import.meta.url)));
    const code = w.nodes.find((n) => n.name === 'Write the email').parameters.jsCode;
    // eslint-disable-next-line no-new-func
    const [out] = new Function('$', '$input', code)(() => ({ all: () => [{ json: mail }] }), { all: () => [{ json: {} }] });
    const mime = Buffer.from(out.json.raw, 'base64url').toString();
    const edge = mime.match(/multipart\/alternative; boundary="(.+?)"/)[1];
    const parts = mime.split(`--${edge}`);
    expect(parts[3].trim()).toBe('--');
    const read = (p) => Buffer.from(p.split('\r\n\r\n')[1], 'base64').toString();
    expect(parts[1]).toContain('text/plain');
    expect(read(parts[1])).toBe(`Hello\r\n\r\n${ref}`);
    expect(parts[2]).toContain('text/html');
    expect(read(parts[2])).toContain('<b>Sam Sample</b>');
  });

  it.each(['n8n-email-send.json', 'n8n-gmail-send.json'])('ships %s, which only joins nodes that exist', (file) => {
    const w = JSON.parse(readFileSync(new URL(`../../connectors/hermes-workshop/${file}`, import.meta.url)));
    const names = new Set(w.nodes.map((n) => n.name));
    for (const [from, { main }] of Object.entries(w.connections)) for (const t of [{ node: from }, ...main.flat()]) expect(names.has(t.node)).toBe(true);
    if (file === 'n8n-email-send.json') expect(w.nodes.find((n) => n.name === 'Send email').parameters.options.appendAttribution).toBe(false);
    // Credentials are chosen in n8n and never shipped.
    expect(w.nodes.some((n) => n.credentials)).toBe(false);
  });
});
