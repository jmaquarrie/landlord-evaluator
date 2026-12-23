// Certificate and repair chasers into the approval queue, and the letting agent scorecard.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let app;
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const iso = (d) => d.toISOString().slice(0, 10);
const inDays = (n) => iso(new Date(Date.now() + n * 86400000));
let agent;
let p1;
let p2;

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null, agent: { notify: null } });
  agent = (await call('POST', '/api/contacts', { name: 'Sam Agent', kind: 'Letting agent', company: 'Sample Lettings', email: 'sam@sample-lettings.example' })).body;
  const e = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
  p1 = (await call('POST', '/api/properties', { entity_id: e.id, name: '12 Sample Street', letting_agent_id: agent.id, acquired_on: '2024-01-01' })).body;
  p2 = (await call('POST', '/api/properties', { entity_id: e.id, name: '7 Example Road', letting_agent_id: agent.id, acquired_on: '2024-01-01' })).body;
  await call('POST', '/api/compliance', { property_id: p1.id, rule_key: 'gas_safety', next_due: inDays(10) });
  await call('POST', '/api/compliance', { property_id: p2.id, rule_key: 'eicr', status: 'missing' });
  await call('POST', '/api/compliance', { property_id: p2.id, rule_key: 'epc', next_due: inDays(400) });
  await call('POST', '/api/tenancies', { property_id: p1.id, rent: 950, start_on: '2025-01-01', status: 'current' });
  await call('POST', '/api/tenancies', { property_id: p2.id, rent: 800, start_on: '2025-01-01', status: 'current' });
  // A posted November statement: rent only for p1, a £620 repair over the £500 limit.
  const start = iso(new Date(Date.now() - 40 * 86400000));
  const end = iso(new Date(Date.now() - 10 * 86400000));
  await db.query("INSERT INTO statements (id, agent_contact_id, period_start, period_end, received_on, status, stated_payout) VALUES ('st1', $1, $2, $3, $4, 'posted', 193.2)", [agent.id, start, end, iso(new Date())]);
  const lines = [[p1.id, 'Rent received', 'Rent', 950], [p1.id, 'Management fee', 'Letting agent fees', -136.8], [p1.id, 'Plumber - leaking trap', 'Repairs', -620]];
  let i = 0;
  for (const [pid, d, c, a] of lines) await db.query('INSERT INTO statement_lines (id, statement_id, position, property_id, description, category, amount) VALUES ($1, $2, $3, $4, $5, $6, $7)', [`l${i}`, 'st1', i++, pid, d, c, a]);
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('chasers', () => {
  it('drafts one certificate email per agent and one per over-limit repair, once', async () => {
    const dry = await call('POST', '/api/chasers/run', { dryRun: true });
    expect(dry.body.count).toBe(2);
    expect((await call('GET', '/api/approvals')).body).toHaveLength(0);

    const run = await call('POST', '/api/chasers/run', {});
    expect(run.body.count).toBe(2);
    const cert = run.body.drafted.find((a) => a.title.startsWith('Ask Sam Agent'));
    expect(cert.title).toBe('Ask Sam Agent for 2 certificates');
    expect(cert.payload.to).toBe('sam@sample-lettings.example');
    expect(cert.payload.body).toMatch(/^Hi Sam,/);
    expect(cert.payload.body).toMatch(/12 Sample Street: Gas safety certificate \(due by/);
    expect(cert.payload.body).toMatch(/7 Example Road: EICR \(not on file\)/);
    expect(cert.payload.body).not.toMatch(/EPC/);
    const repair = run.body.drafted.find((a) => a.title.startsWith('Query'));
    expect(repair.title).toBe('Query £620.00 repair at 12 Sample Street');
    expect(repair.payload.body).toMatch(/over my approval limit of £500/);

    // Running again drafts nothing new while those are waiting.
    const again = await call('POST', '/api/chasers/run', {});
    expect(again.body.count).toBe(0);
    expect(again.body.skipped.filter((s) => s.reason === 'already chased')).toHaveLength(2);

    // Approved and sent: the certificates are marked as requested.
    await call('POST', `/api/approvals/${cert.id}/decide`, { decision: 'approve' });
    await call('POST', `/api/approvals/${cert.id}/complete`, { ok: true });
    const items = (await call('GET', `/api/compliance?property_id=${p2.id}`)).body;
    expect(items.find((c) => c.rule_key === 'eicr').status).toBe('requested');
    // A certificate arriving puts it back to ok.
    const eicr = items.find((c) => c.rule_key === 'eicr');
    const upd = await call('PATCH', `/api/compliance/${eicr.id}`, { last_done: iso(new Date()), status: 'requested' });
    expect(upd.body.status).toBe('ok');
    expect(upd.body.next_due).toBeTruthy();
  });
});

describe('agent scorecard', () => {
  it('scores the agent on rent, repairs, certificates and timing', async () => {
    const r = await call('GET', '/api/reports/agent-scorecard');
    expect(r.status).toBe(200);
    const a = r.body.agents[0];
    expect(a).toMatchObject({
      name: 'Sample Lettings', statements: 1, rentCollected: 950, rentExpected: 1750, missingMonths: 1,
      fees: 136.8, feePercent: 14.4, repairs: 620, overLimitRepairs: 1, avgDaysToStatement: 10, chasersSent: 1,
    });
    expect(a.collectionPercent).toBe(54.3);
    expect(a.score).toBeLessThan(10);
    expect(a.reasons.join(' | ')).toMatch(/expected rent collected/);
  });
});
