// A repair from the agent's email to the paid invoice, with the owner approving every message.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { advanceJobs, readPrice, saysBooked, saysDone } from '../src/domain/maintenance.js';

const QUOTE = ['quote', 'cost', 'price', 'total'];
const DONE = ['completed', 'fixed', 'been done'];

describe('reading a repair email', () => {
  it('finds one clear price and refuses to guess between several', () => {
    expect(readPrice('The plumber can do it. His quote is £180 + VAT.', QUOTE)).toEqual({ amount: 180, plusVat: true });
    expect(readPrice('Quote:\nParts £60\nLabour £120.50\nTotal £180.50', QUOTE)).toEqual({ amount: 180.5, plusVat: false });
    expect(readPrice('Quote A is £1,200. Quote B is £950.', QUOTE)).toEqual({ unclear: true });
    expect(readPrice('Your approval limit is £250 and the rent is £725. No quote yet.', QUOTE)).toBeNull();
    expect(readPrice('Tenant owes £50', QUOTE)).toBeNull();
  });
  it('does not take a plan, a question or a "not" for finished work', () => {
    expect(saysDone('The leak has been fixed. Photos attached.', DONE)).toBe(true);
    for (const t of ['It will be fixed on Monday.', 'It has not been completed.', "It hasn't been done", 'Has it been fixed?', 'Once completed we will send photos.']) {
      expect([t, saysDone(t, DONE)]).toEqual([t, false]);
    }
    expect(saysBooked('The plumber is booked for Friday.', ['booked'])).toBe(true);
    expect(saysBooked('We have not booked it.', ['booked'])).toBe(false);
  });
});

describe('a repair from report to paid invoice', () => {
  let db; let app; let house; let company; let projectId; let n = 0;
  const call = async (method, url, payload) => {
    const res = await app.inject({ method, url, payload });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  const agentSays = (text, files = [], extra = {}) => call('POST', '/api/email/intake', {
    message_id: `m${++n}`, thread_ref: 't1', mailbox: 'me@home.example', from: 'Jo Agent <jo@agent.example>', to: ['me@home.example'],
    subject: 'Leak at 12 Sample Street', text, date: new Date().toISOString(),
    attachments: files.map(([filename, content_type, content]) => ({ filename, content_type, data_base64: Buffer.from(content).toString('base64') })), ...extra,
  });
  const job = async () => (await call('GET', `/api/maintenance/${projectId}`)).body;
  const done = async () => (await job()).steps.filter((s) => s.done_at).map((s) => s.key);
  const waiting = async () => (await call('GET', '/api/approvals?status=pending')).body.filter((a) => a.payload.maintenance);
  const send = async (a) => {
    expect((await call('POST', `/api/approvals/${a.id}/decide`, { decision: 'approve' })).body.status).toBe('approved');
    await call('POST', `/api/approvals/${a.id}/complete`, { ok: true, result: { messageId: `out${++n}`, threadId: 't1', mailbox: 'me@home.example' } });
  };

  beforeAll(async () => {
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'maint-')), agent: { env: {}, notify: null, askAi: null } });
    company = (await call('POST', '/api/entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' })).body;
    const agent = (await call('POST', '/api/contacts', { name: 'Jo Agent', email: 'jo@agent.example', kind: 'letting_agent' })).body;
    house = (await call('POST', '/api/properties', { name: '12 Sample Street', address: '12 Sample Street', entity_id: company.id, letting_agent_id: agent.id, status: 'let' })).body;
    const s = (await call('GET', '/api/config/settings')).body.email || {};
    await call('PUT', '/api/config/settings/email', { value: { ...s, autoDraft: false, proposeMaintenance: true, ownAddresses: ['me@home.example'], domains: [{ domain: 'agent.example', type: 'Letting agent' }] } });
  });
  afterAll(async () => { await app.close(); await db.close(); });

  it('opens a job from the agent email and asks for a quote, sending nothing', async () => {
    const r = await agentSays('Tenant reports a leak under the sink.');
    expect(r.body.property_id).toBe(house.id);
    const start = (await call('GET', '/api/approvals?status=pending')).body.find((a) => a.payload.action === 'start_maintenance');
    projectId = (await call('POST', `/api/approvals/${start.id}/decide`, { decision: 'approve' })).body.result.projectId;
    const [ask, ...rest] = await waiting();
    expect(rest).toEqual([]);
    expect(ask).toMatchObject({ kind: 'email', status: 'pending', payload: { action: 'send_email', to: ['jo@agent.example'], maintenance: { step: 'quote' } } });
    expect(ask.payload.body).toContain('Hi Jo');
    expect(ask.payload.body).not.toContain('{{');
    // Looking again never asks twice.
    await call('POST', '/api/maintenance/run', {});
    expect(await waiting()).toHaveLength(1);
    await send(ask);
    expect(await done()).toEqual(['log']);
  });

  it('chases only after the days in settings, and once', async () => {
    const at = (days) => Date.now() + days * 86400000;
    expect((await advanceJobs(db, { now: at(4) })).proposed).toHaveLength(0);
    expect((await advanceJobs(db, { now: at(6) })).proposed.map((p) => p.title)).toEqual([expect.stringMatching(/^Chase the quote/)]);
    expect((await advanceJobs(db, { now: at(6) })).proposed).toHaveLength(0);
    const [c] = await waiting();
    await call('POST', `/api/approvals/${c.id}/decide`, { decision: 'reject' });
    expect((await advanceJobs(db, { now: at(7) })).proposed).toHaveLength(0);
  });

  it('reads the quote and asks before accepting it; a no waits for another price', async () => {
    await agentSays('The plumber came back. His quote is £400 all in.');
    let [accept] = await waiting();
    expect(accept.title).toContain('Accept £400.00 quote');
    expect(await done()).toEqual(['log', 'quote']);
    await call('POST', `/api/approvals/${accept.id}/decide`, { decision: 'reject' });
    expect(await done()).toEqual(['log']);
    expect(await waiting()).toEqual([]);
    await agentSays('He can do it for a price of £200 plus VAT.');
    [accept] = await waiting();
    expect(accept.title).toContain('£200.00 plus VAT (£240.00)');
    expect((await job()).accepted).toBeNull();
    // A different price arriving after the yes, but before it is sent, is not what was agreed.
    await call('POST', `/api/approvals/${accept.id}/decide`, { decision: 'approve' });
    await agentSays('Now the price is £999.');
    for (const a of await waiting()) await call('POST', `/api/approvals/${a.id}/decide`, { decision: 'reject' });
    await call('POST', `/api/approvals/${accept.id}/complete`, { ok: true, result: { messageId: `out${++n}`, threadId: 't1', mailbox: 'me@home.example' } });
    expect((await job()).accepted).toMatchObject({ amount: 200, plusVat: true });
    expect(await done()).toEqual(['log', 'quote', 'approve']);
  });

  it('needs photos before work counts as finished', async () => {
    await agentSays('The plumber is booked for Friday.');
    expect(await done()).toContain('book');
    await agentSays('The leak has been fixed.');
    expect(await done()).not.toContain('done');
    const [photos] = await waiting();
    expect(photos.payload.maintenance.step).toBe('photos');
    await agentSays('Photo attached.', [['sink.jpg', 'image/jpeg', 'not really a jpeg']]);
    expect(await done()).toContain('done');
    expect(await waiting()).toEqual([]);
  });

  it('flags an invoice above the quote on Today and the bell, and will not close on it', async () => {
    await agentSays('Invoice attached.', [['invoice-77.txt', 'text/plain', 'INVOICE 77\nLeak repair\nTotal £300.00']]);
    expect((await job()).needs).toBe('Invoice is £300.00, you agreed £240.00');
    expect((await waiting()).map((a) => a.payload.maintenance.step)).toEqual(['query']);
    expect((await call('GET', '/api/today')).body.items.find((i) => i.type === 'maintenance')).toMatchObject({ alert: true, title: 'Invoice is £300.00, you agreed £240.00' });
    expect((await call('GET', '/api/notifications')).body.items.some((i) => i.type === 'maintenance')).toBe(true);
    expect((await job()).closed_at).toBeNull();
  });

  it('matches the payment, closes the job and writes the property history', async () => {
    await agentSays('Sorry, corrected invoice attached.', [['invoice-78.txt', 'text/plain', 'INVOICE 78\nLeak repair\nTotal £240.00']]);
    expect((await job()).needs).toBeNull();
    // Another property's cost for the same amount is not this job's.
    const other = (await call('POST', '/api/properties', { name: '14 Sample Street', entity_id: company.id })).body;
    const today = new Date().toISOString().slice(0, 10);
    const line = (property_id) => call('POST', '/api/ledger', { entity_id: company.id, property_id, date: today, amount: -240, category: 'Repairs', description: 'Plumber' });
    await line(other.id);
    await call('POST', '/api/maintenance/run', {});
    expect((await job()).closed_at).toBeNull();
    const paid = (await line(house.id)).body;
    expect((await call('POST', '/api/maintenance/run', {})).body).toMatchObject({ closed: 1, errors: [] });
    const end = await job();
    expect(end.closed_at).toBeTruthy();
    expect(end.steps.every((s) => s.done_at)).toBe(true);
    expect(await waiting()).toEqual([]);
    expect((await call('GET', `/api/ledger/${paid.id}`)).body.project_id).toBe(projectId);
    const log = (await db.query("SELECT text FROM property_log_entries WHERE property_id = $1 AND created_by = 'maintenance'", [house.id])).rows;
    expect(log).toHaveLength(1);
    expect(log[0].text).toMatch(/agreed £240\.00, invoiced £240\.00, paid £240\.00 on .*, 1 photo on file/);
  });

  it('asks the owner when a quote is unclear, then uses what they enter', async () => {
    const m = await agentSays('Boiler is broken. Quote A is £900. Quote B is £1,100.', [], { thread_ref: 't2', subject: 'Boiler at 12 Sample Street' });
    const start = (await call('GET', '/api/approvals?status=pending')).body.find((a) => a.payload.action === 'start_maintenance' && a.record_id === m.body.id);
    projectId = (await call('POST', `/api/approvals/${start.id}/decide`, { decision: 'approve' })).body.result.projectId;
    expect((await job()).needs).toMatch(/more than one price/);
    expect((await call('PATCH', `/api/maintenance/${projectId}`, { quote: -5 })).status).toBe(400);
    const after = (await call('PATCH', `/api/maintenance/${projectId}`, { quote: 900 })).body;
    expect(after.needs).toBeNull();
    expect(after.pending.map((p) => p.title)).toEqual([expect.stringContaining('Accept £900.00 quote')]);
    expect((await call('PATCH', `/api/maintenance/${projectId}`, { paused: true })).body.paused).toBe(true);
    expect((await call('POST', '/api/maintenance/run', {})).body.jobs).toBe(0);
  });
});
