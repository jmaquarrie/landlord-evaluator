// Alerts the owner can trust: one record counts for each check, an empty home isn't "late", costs get a
// suggested property, outside agents see the books only, and a late backup or stopped server is noticed.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FULL_ACCESS } from '../src/domain/access.js';
import { dueItems } from '../src/domain/attention.js';
import { calendarEvents } from '../src/domain/calendar.js';
import { runChasers } from '../src/domain/chasers.js';
import { untiedLines } from '../src/domain/lineProperty.js';
import { agentScorecard } from '../src/domain/scorecard.js';
import { backupProblem, beat } from '../src/domain/serverWatch.js';
import { todayBoxes } from '../src/domain/todayBoxes.js';
import { getRecord as agentGet, listRecords as agentList } from '../src/mcp/data.js';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

const NOW = new Date('2026-06-15T09:00:00Z');
const inDays = (n) => new Date(NOW.getTime() + n * 86400000).toISOString().slice(0, 10);
let db, app, asked, answer, co, home;
const call = async (method, url, payload, token) => {
  const r = await app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};
const add = async (p, body) => { const r = await call('POST', `/api/${p}`, body); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body; };
beforeEach(async () => {
  db = await connectMemory();
  await migrate(db);
  asked = [];
  answer = () => new Response('ok');
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'trust-')), agent: { notify: null, askAi: null, env: {} }, statementAi: null, fetchImpl: async (url, init) => { asked.push([String(url), init]); return answer(url); } });
  co = await add('entities', { name: 'Sample Homes Ltd', kind: 'ltd_company' });
  const agent = await add('contacts', { name: 'Sam Agent', kind: 'Letting agent', email: 'sam@example.test' });
  home = await add('properties', { name: '12 Sample Street', address: '12 Sample Street, Town', entity_id: co.id, status: 'let', acquired_on: '2024-01-01', letting_agent_id: agent.id });
});
afterEach(async () => { await app.close(); await db.close(); });

const certs = async () => (await dueItems(db, { access: FULL_ACCESS, now: NOW })).filter((i) => i.type === 'compliance').map((i) => [i.rule_key, i.alert, i.tone, i.detail]);
const cert = (rule_key, more) => add('compliance', { property_id: home.id, rule_key, ...more });
const everywhere = async () => ({
  alerts: (await certs()).filter((c) => c[1]).length,
  box: (await todayBoxes(db, { access: FULL_ACCESS, ids: ['compliance:due'], now: NOW })),
  chased: (await runChasers(db, { on: inDays(0), dryRun: true })).drafted.filter((d) => /certificate|EPC|EICR|Gas/i.test(d.title)).length,
});

describe('which certificate counts', () => {
  it('ignores a missing record beside a valid one, but not beside one that ran out', async () => {
    await add('tenancies', { property_id: home.id, status: 'current', start_on: '2025-01-01', rent: 700 });
    await cert('epc', { status: 'missing' });
    expect(await certs()).toEqual([['epc', true, 'danger', 'Certificate missing']]);
    expect(await everywhere()).toMatchObject({ alerts: 1, chased: 1 });
    await cert('epc', { last_done: '2023-01-01', next_due: '2033-01-01' });
    expect(await certs()).toEqual([]);
    expect(await everywhere()).toMatchObject({ alerts: 0, chased: 0 });
    // An older one that ran out is replaced by the later one everywhere, and one alert stands for two that ran out.
    await cert('eicr', { last_done: '2020-01-01', next_due: '2025-01-01' });
    await cert('eicr', { last_done: '2021-01-01', next_due: '2026-01-01' });
    await cert('eicr', { status: 'missing' });
    expect(await certs()).toEqual([['eicr', true, 'danger', 'Certificate due']]);
    const card = await agentScorecard(db, { on: inDays(0) });
    expect(card.agents[0]).toMatchObject({ certificatesOverdue: 1, certificatesMissing: 0 });
    const dates = (await calendarEvents(db)).filter((e) => e.uid.startsWith('compliance-')).map((e) => e.date).sort();
    expect(dates).toEqual(['2026-01-01', '2033-01-01']);
    // A record marked not needed never hides one that is.
    await cert('gas_safety', { status: 'missing' });
    await cert('gas_safety', { status: 'not_needed', next_due: '2040-01-01' });
    expect((await certs()).map((c) => c[0]).sort()).toEqual(['eicr', 'gas_safety']);
  });

  it('takes the deposit answer from the tenancy', async () => {
    const t = await add('tenancies', { property_id: home.id, status: 'current', start_on: '2025-01-01', deposit: 800 });
    await cert('deposit', { status: 'missing' });
    let due = await dueItems(db, { access: FULL_ACCESS, now: NOW });
    expect(due.filter((i) => /deposit/i.test(i.title)).map((i) => i.title)).toEqual(['Unprotected deposit · 12 Sample Street']);
    await call('PATCH', `/api/tenancies/${t.id}`, { deposit_protected_on: '2025-01-05' });
    due = await dueItems(db, { access: FULL_ACCESS, now: NOW });
    expect(due.filter((i) => /deposit/i.test(i.title))).toEqual([]);
    // A second tenancy without it still shows.
    await add('tenancies', { property_id: home.id, status: 'current', start_on: '2026-06-01', deposit: 500 });
    due = await dueItems(db, { access: FULL_ACCESS, now: NOW });
    expect(due.filter((i) => /deposit/i.test(i.title))).toHaveLength(1);
  });

  it('lets checks wait while the home is empty, until a new tenancy is coming', async () => {
    await add('tenancies', { property_id: home.id, status: 'ended', start_on: '2025-01-01', ended_on: inDays(-20) });
    await cert('eicr', { status: 'missing' });
    await cert('gas_safety', { next_due: inDays(-5) });
    await cert('epc', { status: 'missing' });
    const waits = [false, 'neutral', 'Empty: needed before the next let'];
    expect((await certs()).sort()).toEqual([['eicr', ...waits], ['epc', true, 'danger', 'Certificate missing'], ['gas_safety', ...waits]]);
    expect(await everywhere()).toMatchObject({ alerts: 1 });
    // The owner can change which checks wait.
    const rules = (await call('GET', '/api/config/settings')).body.compliance_rules.map((r) => (r.key === 'eicr' ? { ...r, letOnly: false } : r));
    await call('PUT', '/api/config/settings/compliance_rules', { value: rules });
    expect((await certs()).filter((c) => c[1]).map((c) => c[0]).sort()).toEqual(['eicr', 'epc']);
    await add('tenancies', { property_id: home.id, status: 'upcoming', start_on: inDays(10) });
    expect((await certs()).filter((c) => c[1])).toHaveLength(3);
  });

  it('brings the EPC check up to date from the register, without a second record', async () => {
    const epc = await cert('epc', { status: 'missing', notes: 'Asked the seller' });
    await db.query('UPDATE properties SET area_data = $2 WHERE id = $1', [home.id, JSON.stringify({ epc: { certificates: [{ certificate: '0000-1111', lodged: '2024-02-01', expires: '2034-02-01', band: 'C', score: 70 }] } })]);
    for (let i = 0; i < 2; i++) {
      const r = await call('POST', `/api/properties/${home.id}/epc-compliance`, { certificate: '0000-1111' });
      expect(r.body).toMatchObject({ id: epc.id, status: 'ok', next_due: '2034-02-01', notes: 'Asked the seller\nEPC C (70) from the register, certificate 0000-1111' });
    }
    expect((await call('GET', '/api/compliance')).body).toHaveLength(1);
  });
});

describe('money', () => {
  const line = (id, date, amount, description, source = 'freeagent') => db.query(
    "INSERT INTO ledger_lines (id, entity_id, date, amount, category, source, external_ref, description) VALUES ($1, $2, $3, $4, 'Repairs', $5, $1, $6)", [id, co.id, date, amount, source, description]);
  const connect = () => db.query("INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at) VALUES ($1, 'sandbox', 'x', 'x', now())", [co.id]);

  it('suggests a property and says why, and ties nothing by itself', async () => {
    await connect();
    const two = await add('properties', { name: '30 Example Road', address: '30 Example Road', entity_id: co.id, status: 'let', acquired_on: '2025-06-01' });
    await line('old', '2025-01-10', -50, 'Locksmith');
    await line('street', '2026-01-10', -60, 'Gutters, Example Road');
    await line('plumb1', '2026-02-10', -70, 'PLUMB CO 10 FEB 1234');
    await line('plumb2', '2026-03-10', -75, 'Plumb Co 10 Mar 9876');
    await line('soft1', '2026-03-11', -9, 'Software 111');
    await line('soft2', '2026-04-11', -9, 'Software 222');
    await line('unknown', '2026-04-12', -20, 'Cleaner');
    await line('before', '2020-01-01', -20, 'Before anything was owned');
    const see = async () => Object.fromEntries((await untiedLines(db)).lines.map((l) => [l.id, l.suggestion && [l.suggestion, l.why]]));
    expect(await see()).toEqual({ old: [home.id, 'The only property this owner had then'], street: [two.id, 'The description has the street name'], plumb1: null, plumb2: null, soft1: null, soft2: null, unknown: null });
    await call('PUT', '/api/freeagent/lines/property', { ids: ['plumb1'], property_id: home.id });
    await call('PUT', '/api/freeagent/lines/property', { ids: ['soft1'], property_id: null });
    expect(await see()).toMatchObject({ plumb2: [home.id, 'You chose this for the same payee before'], soft2: null });
    expect((await db.query('SELECT property_id FROM ledger_lines WHERE id = $1', ['plumb2'])).rows[0].property_id).toBeNull();
    expect((await call('GET', '/api/freeagent/lines/untied')).body).toMatchObject({ total: 5 });
  });

  it('gives outside agents the books only, once an owner is connected', async () => {
    const key = { name: 'Reader', entity_ids: [co.id], areas: ['money'] };
    await line('bank', '2026-05-01', 700, 'Rent');
    await line('statement', '2026-05-01', 700, 'Rent from agent', 'statement');
    const seen = async () => (await agentList(db, key, { type: 'transactions' })).records.map((r) => r.id).sort();
    expect(await seen()).toEqual(['bank', 'statement']);
    await connect();
    expect(await seen()).toEqual(['bank']);
    await expect(agentGet(db, key, { type: 'transactions', id: 'statement' })).rejects.toThrow('No record');
  });
});

describe('server and backups', () => {
  it('warns when a backup is late, and when none was ever made on a real database', async () => {
    const at = (n) => db.query("INSERT INTO server_marks (name, at) VALUES ('backup', $1) ON CONFLICT (name) DO UPDATE SET at = EXCLUDED.at", [new Date(NOW.getTime() - n * 86400000)]);
    const alerts = async (opts) => (await dueItems(db, { access: FULL_ACCESS, now: NOW, ...opts })).filter((i) => i.type === 'backup_late').map((i) => i.title);
    expect(await alerts()).toEqual([]);
    expect(await backupProblem({ ...db, kind: 'postgres', query: db.query }, { days: 2 })).toMatchObject({ at: null });
    await at(1);
    expect(await alerts()).toEqual([]);
    await at(4);
    expect(await alerts()).toEqual(['Backup is late']);
    expect(await alerts({ access: { isOwner: false, read: new Set([co.id]), write: new Set() } })).toEqual([]);
    await db.query("UPDATE settings SET value = jsonb_set(value, '{backupDays}', '0') WHERE key = 'attention_windows'");
    expect(await alerts()).toEqual([]);
  });

  it('tells only the owner’s own address that it is running, with nothing about them', async () => {
    const put = (url, token) => call('PUT', '/api/server-watch/heartbeat', { url }, token);
    expect(await beat(db, { fetchImpl: () => { throw new Error('no address, so no request'); } })).toBeNull();
    for (const bad of ['http://watch.example.test/abc', 'not an address', 'file:///etc/passwd']) expect((await put(bad)).status).toBe(400);
    const on = await put('https://watch.example.test/secret-part');
    expect(on.body.heartbeat).toMatchObject({ host: 'watch.example.test', last: { ok: true } });
    expect(JSON.stringify(on.body)).not.toContain('secret-part');
    expect(asked).toHaveLength(1);
    expect(asked[0][0]).toBe('https://watch.example.test/secret-part');
    expect(asked[0][1]).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(asked[0][1].headers || asked[0][1].body).toBeUndefined();
    expect(JSON.stringify((await db.query('SELECT * FROM audit_log')).rows)).not.toContain('secret-part');
    answer = () => { throw new Error('down'); };
    expect(await beat(db, { fetchImpl: async () => answer() })).toMatchObject({ ok: false });
    expect((await put('')).body.heartbeat.host).toBeNull();
    // Members and the automation token can't see or change it.
    const owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: 'a-long-enough-password' })).body.token;
    await call('POST', '/api/users', { email: 'm@example.test', name: 'M', password: 'a-long-enough-password', access: [{ entity_id: co.id, level: 'write' }] }, owner);
    const member = (await call('POST', '/api/auth/login', { email: 'm@example.test', password: 'a-long-enough-password' })).body.token;
    expect((await call('GET', '/api/server-watch', undefined, member)).status).toBe(403);
    expect((await put('https://x.example.test/', member)).status).toBe(403);
    expect((await call('GET', '/api/freeagent/lines/untied', undefined, member)).status).toBe(403);
  });
});
