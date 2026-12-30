// Tests for rent ledger schedule generation (pro-rata), statement/bank reconciliation,
// discrepancy detection, manual waive/notes, arrears chase approvals, ownership and manager access.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { buildMonthlySchedule } from '../src/domain/rentLedger.js';

const PASSWORD = 'a-long-enough-password';
let db, app, dir, owner, memberA, financeMgr, workMgr, entA, entB, propA, propB, tenancyA, tenancyB, agentId;

const call = async (method, url, payload, token) => {
  const res = await app.inject({
    method,
    url,
    payload,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  let body = res.body;
  try { body = JSON.parse(res.body); } catch { /* plain text */ }
  return { status: res.statusCode, body };
};

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'rent-ledger-'));
  app = await buildApp({ db, attachmentsDir: dir, agent: { notify: null, askAi: null } });

  owner = (await call('POST', '/api/auth/setup', { email: 'owner@example.test', name: 'Owner', password: PASSWORD })).body.token;
  entA = (await call('POST', '/api/entities', { name: 'Entity A Ltd', kind: 'ltd_company' }, owner)).body;
  entB = (await call('POST', '/api/entities', { name: 'Entity B Ltd', kind: 'ltd_company' }, owner)).body;

  await call('POST', '/api/users', { email: 'membera@example.test', name: 'Member A', password: PASSWORD, role: 'member', access: [{ entity_id: entA.id, level: 'write' }] }, owner);
  memberA = (await call('POST', '/api/auth/login', { email: 'membera@example.test', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'fin@example.test', name: 'Finance Mgr', password: PASSWORD, role: 'manager', areas: ['finance'] }, owner);
  financeMgr = (await call('POST', '/api/auth/login', { email: 'fin@example.test', password: PASSWORD })).body.token;
  await call('POST', '/api/users', { email: 'work@example.test', name: 'Work Mgr', password: PASSWORD, role: 'manager', areas: ['work'] }, owner);
  workMgr = (await call('POST', '/api/auth/login', { email: 'work@example.test', password: PASSWORD })).body.token;

  agentId = (await call('POST', '/api/contacts', { name: 'Sample Lettings', email: 'agent@example.test' }, owner)).body.id;
  propA = (await call('POST', '/api/properties', { entity_id: entA.id, name: '12 Sample Street', letting_agent_id: agentId }, owner)).body;
  propB = (await call('POST', '/api/properties', { entity_id: entB.id, name: '34 Other Road' }, owner)).body;

  tenancyA = (await call('POST', '/api/tenancies', {
    property_id: propA.id,
    tenants: ['Alex Tenant'],
    status: 'current',
    start_on: '2026-01-01',
    rent: 1000,
    rent_frequency: 'monthly',
    rent_due_day: 1,
    agent_contact_id: agentId,
  }, owner)).body;

  tenancyB = (await call('POST', '/api/tenancies', {
    property_id: propB.id,
    tenants: ['Sam Tenant'],
    status: 'current',
    start_on: '2026-01-01',
    rent: 800,
    rent_frequency: 'monthly',
    rent_due_day: 1,
  }, owner)).body;

  // Statement for propA in 2026-02: short rent (£800 instead of £1,000), agent fee (£80), repair deduction (£150), no bank match.
  await db.query("INSERT INTO statements (id, agent_contact_id, period_start, period_end, status) VALUES ('st-feb', $1, '2026-02-01', '2026-02-28', 'posted')", [agentId]);
  await db.query("INSERT INTO statement_lines (id, statement_id, property_id, date, description, category, amount) VALUES ('sl-1', 'st-feb', $1, '2026-02-05', 'Rent received', 'Rent', 800)", [propA.id]);
  await db.query("INSERT INTO statement_lines (id, statement_id, property_id, date, description, category, amount) VALUES ('sl-2', 'st-feb', $1, '2026-02-05', 'Management fee', 'Letting agent fees', -80)", [propA.id]);
  await db.query("INSERT INTO statement_lines (id, statement_id, property_id, date, description, category, amount) VALUES ('sl-3', 'st-feb', $1, '2026-02-06', 'Tap repair', 'Repairs', -150)", [propA.id]);

  // Statement for propA in 2026-01: full rent (£1,000) with matching bank payout.
  await db.query("INSERT INTO bank_accounts (id, entity_id, name, external_url) VALUES ('ba-1', $1, 'Main Bank', 'https://fa.example/ba/1')", [entA.id]);
  await db.query("INSERT INTO statements (id, agent_contact_id, period_start, period_end, status) VALUES ('st-jan', $1, '2026-01-01', '2026-01-31', 'posted')", [agentId]);
  await db.query("INSERT INTO statement_lines (id, statement_id, property_id, date, description, category, amount) VALUES ('sl-j1', 'st-jan', $1, '2026-01-03', 'Rent received', 'Rent', 1000)", [propA.id]);
  await db.query("INSERT INTO bank_transactions (id, entity_id, bank_account_id, dated_on, amount, statement_id, match_status) VALUES ('bt-j1', $1, 'ba-1', '2026-01-10', 900, 'st-jan', 'matched')", [entA.id]);
}, 60000);

afterAll(async () => {
  await app.close();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

describe('rent ledger pure schedule', () => {
  it('calculates exact pro-rata rent for mid-month tenancy start and end', () => {
    const sched = buildMonthlySchedule({
      rent: 900,
      rent_frequency: 'monthly',
      rent_due_day: 1,
      start_on: '2026-04-16', // 15 days active out of 30
      ended_on: '2026-05-10', // 10 days active out of 31
      agent_contact_id: 'a1',
    }, { fromMonth: '2026-04', toMonth: '2026-06', defaultAgentFeePct: 10 });
    expect(sched).toHaveLength(2);
    expect(sched[0]).toMatchObject({ period_month: '2026-04', due_on: '2026-04-16', expected_amount: 450, agent_fee_amount: 45, net_expected: 405 });
    expect(sched[1].expected_amount).toBeCloseTo((900 * 10) / 31, 2);
  });
});

describe('rent ledger reconciliation and access', () => {
  it('checks payment tolerance, rejects invalid settings and keeps payout differences separate from rent', async () => {
    const url = '/api/config/settings/rent_ledger';
    for (const value of [{ toleranceGbp: -1 }, { graceDays: 1.2 }, { defaultAgentFeePct: 101 }]) {
      expect((await call('PUT', url, { value }, owner)).status).toBe(400);
    }
    const preview = async () => (await call('GET',
      '/api/rent-ledger/preview?from=2026-01&to=2026-01&property_id=' + propA.id, undefined, owner)).body.changes[0];
    const bank = amount => db.query("UPDATE bank_transactions SET amount=$1 WHERE id='bt-j1'", [amount]);
    try {
      await bank(999);
      expect((await preview()).after.discrepancy_flags).toEqual([]);
      await bank(998.99);
      expect((await preview()).after.discrepancy_flags).toEqual(['payout_mismatch']);
      await db.query("UPDATE statement_lines SET amount=1020 WHERE id='sl-j1'");
      await bank(1020);
      expect((await preview()).after.discrepancy_flags).toEqual(['overpaid']);
    } finally {
      await bank(900);
      await db.query("UPDATE statement_lines SET amount=1000 WHERE id='sl-j1'");
    }
  });

  it('previews without writing, blocks stale evidence and applies only the reviewed property', async () => {
    const range = { from: '2026-02', to: '2026-02', property_id: propA.id };
    const url = '/api/rent-ledger/preview?' + new URLSearchParams(range);
    const apply = revision => call('POST', '/api/rent-ledger/apply', { ...range, revision }, memberA);
    const rows = async () => (await db.query('SELECT * FROM rent_ledger_entries')).rows;
    expect((await call('GET', url, undefined, workMgr)).status).toBe(403);
    expect((await call('GET', '/api/rent-ledger/preview?from=2026-13', undefined, owner)).status).toBe(400);
    const first = await call('GET', url, undefined, memberA);
    expect(first.status).toBe(200);
    expect(first.body.changes).toHaveLength(1);
    expect(first.body.changes[0]).toMatchObject({ evidence: 'statement', after: {
      expected_amount: 1000, received_amount: 800, deductions_amount: 150, agent_fee_amount: 80,
    } });
    expect(await rows()).toHaveLength(0);
    await db.query("UPDATE statement_lines SET amount=810 WHERE property_id=$1 AND category='Rent' AND amount=800", [propA.id]);
    expect((await apply(first.body.revision)).status).toBe(409);
    expect(await rows()).toHaveLength(0);
    const next = (await call('GET', url, undefined, memberA)).body;
    expect((await apply(next.revision)).body).toEqual({ changed: 1, removed: 0 });
    expect((await rows()).map(r => r.received_amount)).toEqual([810]);
    expect((await apply(next.revision)).status).toBe(409);
    expect((await call('GET', url, undefined, memberA)).body.changes).toEqual([]);
    await db.query("UPDATE statement_lines SET amount=800 WHERE property_id=$1 AND category='Rent' AND amount=810", [propA.id]);
  });

  it('reconciles statements and bank payouts and flags short pay, missing payout, and unexplained deduction', async () => {
    const synced = await call('POST', '/api/rent-ledger/sync', { from: '2026-01', to: '2026-03', as_of: '2026-03-20' }, owner);
    expect(synced.status).toBe(200);
    expect(synced.body.synced).toBe(6); // 2 tenancies × 3 months

    const janA = synced.body.entries.find((e) => e.tenancy_id === tenancyA.id && e.period_month === '2026-01');
    expect(janA.status).toBe('paid');
    expect(janA.bank_transaction_id).toBe('bt-j1');
    // The tenant paid in full but the bank received £900 against £1,000 on the statement.
    expect(janA.discrepancy_flags).toEqual(['payout_mismatch']);

    const febA = synced.body.entries.find((e) => e.tenancy_id === tenancyA.id && e.period_month === '2026-02');
    expect(febA.status).toBe('part_paid');
    expect(febA.received_amount).toBe(800);
    expect(febA.deductions_amount).toBe(150);
    expect(febA.discrepancy_flags).toEqual(expect.arrayContaining(['short_paid', 'missing_payout', 'unexplained_deduction']));

    const marA = synced.body.entries.find((e) => e.tenancy_id === tenancyA.id && e.period_month === '2026-03');
    expect(marA.status).toBe('arrears');

    // Manual waive and note survive a subsequent sync.
    const waived = await call('PATCH', `/api/rent-ledger/${marA.id}`, { status: 'waived', notes: 'Agreed void refurbishment' }, owner);
    expect(waived.status).toBe(200);
    const resync = await call('POST', '/api/rent-ledger/sync', { from: '2026-01', to: '2026-03', as_of: '2026-03-20' }, owner);
    const marAAfter = resync.body.entries.find((e) => e.id === marA.id);
    expect(marAAfter.status).toBe('waived');
    expect(marAAfter.notes).toBe('Agreed void refurbishment');

    // Arrears chase goes through approvals.
    const chase = await call('POST', `/api/rent-ledger/${febA.id}/chase`, {}, owner);
    expect(chase.status).toBe(201);
    expect(chase.body.kind).toBe('email');
    expect(chase.body.payload.to).toBe('agent@example.test');
    const { decide } = await import('../src/domain/approvals.js');
    await db.query("UPDATE statement_lines SET amount=1000 WHERE property_id=$1 AND category='Rent' AND amount=800", [propA.id]);
    await expect(decide(db, chase.body.id, { decision: 'approve' }, { actor: 'owner' })).rejects.toThrow('reconcile again');
  });

  it('enforces entity isolation for members and area rules for managers', async () => {
    const memberList = (await call('GET', '/api/rent-ledger', undefined, memberA)).body;
    expect(memberList.entries.length).toBeGreaterThan(0);
    expect(memberList.entries.every((e) => e.entity_id === entA.id)).toBe(true);
    const bEntry = (await call('GET', `/api/rent-ledger?property_id=${propB.id}`, undefined, owner)).body.entries[0];
    expect(bEntry.entity_id).toBe(entB.id);
    expect((await call('PATCH', `/api/rent-ledger/${bEntry.id}`, { notes: 'hack' }, memberA)).status).toBe(403);

    expect((await call('GET', '/api/rent-ledger', undefined, financeMgr)).status).toBe(200);
    expect((await call('GET', '/api/rent-ledger', undefined, workMgr)).status).toBe(403);
  });
});

describe('what a review found', () => {
  const sync = async (property) => (await call('POST', '/api/rent-ledger/sync', { from: '2026-05', to: '2026-05', as_of: '2026-05-20', property_id: property }, owner)).body.entries;

  it('keeps a month marked paid by hand until it is handed back', async () => {
    const [entry] = await sync(propB.id);
    expect(entry.status).toBe('arrears');
    await call('PATCH', `/api/rent-ledger/${entry.id}`, { status: 'paid' }, owner);
    expect((await sync(propB.id))[0]).toMatchObject({ status: 'paid', received_amount: 800, discrepancy_flags: [] });
    await call('PATCH', `/api/rent-ledger/${entry.id}`, { notes: 'Cash' }, owner);
    expect((await sync(propB.id))[0]).toMatchObject({ status: 'paid', notes: 'Cash' });
    await call('PATCH', `/api/rent-ledger/${entry.id}`, { status: 'due' }, owner);
    expect((await sync(propB.id))[0]).toMatchObject({ status: 'arrears', received_amount: 0 });
    const chase = await call('POST', `/api/rent-ledger/${entry.id}/chase`, {}, owner);
    expect(chase.status).toBe(400); // no agent, so nobody to email
  });

  it('counts rent once when two tenancies share a property', async () => {
    const p = (await call('POST', '/api/properties', { entity_id: entA.id, name: '7 Sample Rooms' }, owner)).body;
    for (const rent of [600, 400]) await call('POST', '/api/tenancies', { property_id: p.id, tenants: ['R'], status: 'current', start_on: '2026-01-01', rent, rent_frequency: 'monthly', rent_due_day: 1 }, owner);
    await db.query("INSERT INTO statements (id, agent_contact_id, period_start, period_end, status) VALUES ('st-may', $1, '2026-05-01', '2026-05-31', 'posted')", [agentId]);
    await db.query("INSERT INTO statement_lines (id, statement_id, property_id, date, description, category, amount) VALUES ('sl-r', 'st-may', $1, '2026-05-03', 'Rent', 'Rent', 1000)", [p.id]);
    const entries = await sync(p.id);
    expect(entries.map((e) => e.received_amount).sort()).toEqual([400, 600]);
    expect(entries.every((e) => e.status === 'paid')).toBe(true);
    await db.query("INSERT INTO statement_lines (id, statement_id, property_id, date, description, category, amount) VALUES ('sl-extra','st-may',$1,'2026-05-01','Rent','Rent',500)", [propA.id]);
    await db.query("INSERT INTO bank_transactions (id, entity_id, bank_account_id, dated_on, amount, statement_id, match_status) VALUES ('bt-extra',$1,'ba-1','2026-05-10',1500,'st-may','matched')", [entA.id]);
    expect((await sync(p.id)).map((e) => e.net_received).sort()).toEqual([400, 600]);
    expect((await sync(propA.id))[0].net_received).toBe(500);
    expect((await sync(undefined)).reduce((s, e) => s + e.net_received, 0)).toBe(1500);
    await db.query("UPDATE bank_transactions SET statement_id=NULL WHERE id='bt-extra'");
    const [removed] = await sync(propA.id);
    expect(removed.bank_transaction_id).toBeNull();
    expect(removed.discrepancy_flags).toContain('missing_payout');
  });
});

describe('empty homes and rent received by hand (F-626)', () => {
  const sync = (body = {}) => call('POST', '/api/rent-ledger/sync', { from: '2026-01', to: '2026-03', as_of: '2026-03-20', ...body }, owner);
  const months = async (id) => (await call('GET', `/api/rent-ledger?property_id=${id}`, undefined, owner)).body.entries.map((e) => e.period_month).filter((m) => m <= '2026-03').sort();
  const line = (id, over = {}) => {
    const l = { entity: entB.id, property: null, date: '2026-02-03', amount: 640, ...over };
    return db.query("INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, source, external_ref, description) VALUES ($1, $2, $3, $4, $5, 'Rent', 'freeagent', $1, 'Sample payment')", [id, l.entity, l.property, l.date, l.amount]);
  };

  it('expects nothing while the property is empty, but keeps months that were paid or changed by hand', async () => {
    await line('l-jan', { property: propB.id, date: '2026-01-02', amount: 800 });
    await sync({ property_id: propB.id });
    expect(await months(propB.id)).toEqual(['2026-01', '2026-02', '2026-03']);
    await call('PATCH', `/api/properties/${propB.id}`, { status: 'void' }, owner);
    expect(await months(propB.id)).toEqual(['2026-01']); // straight away, before any sync
    await sync({ property_id: propB.id });
    expect((await db.query('SELECT period_month FROM rent_ledger_entries WHERE property_id = $1', [propB.id])).rows.filter((r) => r.period_month <= '2026-03')).toEqual([{ period_month: '2026-01' }]);
    await call('PATCH', `/api/properties/${propB.id}`, { status: 'let' }, owner);
    await sync({ property_id: propB.id });
    expect(await months(propB.id)).toEqual(['2026-01', '2026-02', '2026-03']);
  });

  it('drops months after a tenancy’s end date, and ended tenancies with no date', async () => {
    await call('PATCH', `/api/tenancies/${tenancyB.id}`, { status: 'ended', ended_on: '2026-02-14' }, owner);
    const range = { property_id: propB.id, from: '2026-01', to: '2026-03' };
    const preview = (await call('GET', '/api/rent-ledger/preview?' + new URLSearchParams(range), undefined, owner)).body;
    expect(preview.changes.filter(r => !r.after).map(r => r.period_month)).toEqual(['2026-03']);
    expect((await db.query('SELECT id FROM rent_ledger_entries WHERE id = $1', [preview.changes.find(r => !r.after).id])).rows).toHaveLength(1);
    const applied = await call('POST', '/api/rent-ledger/apply', { ...range, revision: preview.revision }, owner);
    expect(applied.body.removed).toBe(1);
    expect(await months(propB.id)).toEqual(['2026-01', '2026-02']);
    await call('PATCH', `/api/tenancies/${tenancyB.id}`, { ended_on: null }, owner);
    expect(await months(propB.id)).toEqual(['2026-01']);
    await call('PATCH', `/api/tenancies/${tenancyB.id}`, { status: 'current' }, owner);
    await sync({ property_id: propB.id });
  });

  it('takes the amount from the transaction it is tied to, and never counts that twice', async () => {
    const entry = async (m) => (await call('GET', `/api/rent-ledger?property_id=${propB.id}&from=${m}&to=${m}`, undefined, owner)).body.entries[0];
    await line('l-feb', { property: propB.id, date: '2026-03-02', amount: 640 }); // February's, paid late
    await line('l-other', { entity: entA.id, amount: 800 });
    const feb = await entry('2026-02');
    const offered = (await call('GET', `/api/rent-ledger/${feb.id}/lines`, undefined, owner)).body;
    expect(offered.map((l) => l.id)).toEqual(expect.arrayContaining(['l-feb']));
    expect(offered.map((l) => l.id)).not.toContain('l-other'); // another owner's money

    const tied = await call('PATCH', `/api/rent-ledger/${feb.id}`, { ledger_line_id: 'l-feb' }, owner);
    expect(tied.body).toMatchObject({ received_amount: 640, status: 'part_paid', set_by_hand: true, ledger_line_id: 'l-feb' });
    expect(tied.body.discrepancy_flags).toEqual(['short_paid']);
    await sync({ property_id: propB.id });
    expect(await entry('2026-02')).toMatchObject({ received_amount: 640, status: 'part_paid', line_date: '2026-03-02' });
    expect(await entry('2026-03')).toMatchObject({ received_amount: 0, status: 'arrears' }); // not counted again for the month it arrived in

    const mar = await entry('2026-03');
    expect((await call('PATCH', `/api/rent-ledger/${mar.id}`, { ledger_line_id: 'l-feb' }, owner)).status).toBe(400);
    expect((await call('PATCH', `/api/rent-ledger/${mar.id}`, { ledger_line_id: 'l-other' }, owner)).status).toBe(400);
    expect((await call('PATCH', `/api/rent-ledger/${mar.id}`, { received_amount: 'lots' }, owner)).status).toBe(400);
    expect((await call('PATCH', `/api/rent-ledger/${mar.id}`, { received_amount: 800 }, owner)).body).toMatchObject({ status: 'paid', discrepancy_flags: [] });
    expect((await call('PATCH', `/api/rent-ledger/${feb.id}`, { status: 'due' }, owner)).body).toMatchObject({ ledger_line_id: null, set_by_hand: false });
    expect((await call('GET', `/api/rent-ledger/${feb.id}/lines`, undefined, memberA)).status).toBe(403);
  });
});

describe('rent ledger sync to Finance (Option A)', () => {
  const booksRent = async (entityId, propertyId = null) => {
    const qs = new URLSearchParams({ from: '2026-06-01', to: '2026-06-30', entity_id: entityId });
    if (propertyId) {
      qs.set('detail', 'property');
      qs.set('property_id', propertyId);
    }
    const res = await call('GET', `/api/reports/books?${qs}`, undefined, owner);
    expect(res.status).toBe(200);
    return res.body;
  };

  it('mirrors manual rent receipts to ledger_lines for unconnected entities and switches cleanly when FreeAgent connects', async () => {
    const syncRes = await call('POST', '/api/rent-ledger/sync', { from: '2026-06', to: '2026-06', as_of: '2026-06-20', property_id: propB.id }, owner);
    expect(syncRes.status).toBe(200);
    const jun = syncRes.body.entries.find((e) => e.property_id === propB.id && e.period_month === '2026-06');
    expect(jun.freeagent_connected).toBe(false);
    expect(jun.mirrored_to_books).toBe(false);

    // Marking rent paid mirrors a source='rent_ledger' line into ledger_lines and shows in Finance books.
    const paid = await call('PATCH', `/api/rent-ledger/${jun.id}`, { status: 'paid', received_amount: 800 }, owner);
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ status: 'paid', received_amount: 800, freeagent_connected: false, mirrored_to_books: true });

    const mirrorRows = async () => (await db.query("SELECT * FROM ledger_lines WHERE entity_id = $1 AND source = 'rent_ledger' AND external_ref = $2", [entB.id, `rent_ledger:${jun.id}`])).rows;
    expect(await mirrorRows()).toHaveLength(1);
    expect((await mirrorRows())[0]).toMatchObject({ property_id: propB.id, date: '2026-06-01', amount: 800, category: 'Rent', flow: 'income', capital_or_revenue: 'revenue', property_by: 'hand' });

    let books = await booksRent(entB.id);
    expect(books.totals.income).toBe(800);

    // Editing the amount updates the mirrored line (still exactly one row).
    await call('PATCH', `/api/rent-ledger/${jun.id}`, { received_amount: 750 }, owner);
    expect(await mirrorRows()).toHaveLength(1);
    expect((await mirrorRows())[0].amount).toBe(750);
    books = await booksRent(entB.id);
    expect(books.totals.income).toBe(750);

    // Re-syncing does not double-count.
    await call('POST', '/api/rent-ledger/sync', { from: '2026-06', to: '2026-06', as_of: '2026-06-20', property_id: propB.id }, owner);
    expect(await mirrorRows()).toHaveLength(1);
    const listed = (await call('GET', `/api/rent-ledger?property_id=${propB.id}&from=2026-06&to=2026-06`, undefined, owner)).body.entries[0];
    expect(listed.mirrored_to_books).toBe(true);
    books = await booksRent(entB.id);
    expect(books.totals.income).toBe(750);

    // Adding a note preserves the mirrored line.
    const noted = await call('PATCH', `/api/rent-ledger/${jun.id}`, { notes: 'Bank transfer' }, owner);
    expect(noted.body.mirrored_to_books).toBe(true);
    expect(await mirrorRows()).toHaveLength(1);

    // Connecting FreeAgent automatically excludes rent_ledger rows from Finance books.
    await db.query("INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at) VALUES ($1, 'sandbox', 'test-tok', 'test-ref', '2030-01-01T00:00:00Z')", [entB.id]);
    try {
      books = await booksRent(entB.id);
      expect(books.totals.income).toBe(0);
    } finally {
      await db.query('DELETE FROM freeagent_connections WHERE entity_id = $1', [entB.id]);
    }

    // Waiving deletes the mirrored line and drops books back to 0.
    const waived = await call('PATCH', `/api/rent-ledger/${jun.id}`, { status: 'waived' }, owner);
    expect(waived.body.mirrored_to_books).toBe(false);
    expect(await mirrorRows()).toHaveLength(0);
    expect((await booksRent(entB.id)).totals.income).toBe(0);

    // Setting paid again then undoing ('due') also removes the mirrored line.
    await call('PATCH', `/api/rent-ledger/${jun.id}`, { received_amount: 800 }, owner);
    expect(await mirrorRows()).toHaveLength(1);
    const undone = await call('PATCH', `/api/rent-ledger/${jun.id}`, { status: 'due' }, owner);
    expect(undone.body.mirrored_to_books).toBe(false);
    expect(await mirrorRows()).toHaveLength(0);
    expect((await booksRent(entB.id)).totals.income).toBe(0);
  });

  it('never creates synthetic lines for FreeAgent-connected entities and tags unassigned linked lines to the property', async () => {
    await db.query("INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at) VALUES ($1, 'sandbox', 'test-tok', 'test-ref', '2030-01-01T00:00:00Z')", [entB.id]);
    try {
      const syncRes = await call('POST', '/api/rent-ledger/sync', { from: '2026-06', to: '2026-06', as_of: '2026-06-20', property_id: propB.id }, owner);
      const jun = syncRes.body.entries.find((e) => e.property_id === propB.id && e.period_month === '2026-06');
      expect(jun.freeagent_connected).toBe(true);

      // Unlinked manual receipt creates NO synthetic ledger_lines row.
      const unlinked = await call('PATCH', `/api/rent-ledger/${jun.id}`, { status: 'paid', received_amount: 800 }, owner);
      expect(unlinked.status).toBe(200);
      expect(unlinked.body).toMatchObject({ freeagent_connected: true, mirrored_to_books: false });
      const mirrors = (await db.query("SELECT * FROM ledger_lines WHERE entity_id = $1 AND source = 'rent_ledger' AND external_ref = $2", [entB.id, `rent_ledger:${jun.id}`])).rows;
      expect(mirrors).toHaveLength(0);

      // Linking to an unassigned FreeAgent line tags its property_id and property_by = 'hand'.
      await db.query(
        "INSERT INTO ledger_lines (id, entity_id, property_id, date, amount, category, capital_or_revenue, flow, source, external_ref, description) VALUES ('fa-jun-unassigned', $1, NULL, '2026-06-03', 800, 'Rent', 'revenue', 'income', 'freeagent', 'fa-jun-unassigned', 'Tenant payment')",
        [entB.id],
      );
      const linked = await call('PATCH', `/api/rent-ledger/${jun.id}`, { ledger_line_id: 'fa-jun-unassigned' }, owner);
      expect(linked.status).toBe(200);
      expect(linked.body).toMatchObject({ ledger_line_id: 'fa-jun-unassigned', received_amount: 800, freeagent_connected: true, mirrored_to_books: false });

      const faRow = (await db.query("SELECT property_id, property_by FROM ledger_lines WHERE id = 'fa-jun-unassigned'")).rows[0];
      expect(faRow).toEqual({ property_id: propB.id, property_by: 'hand' });

      const propBooks = await booksRent(entB.id, propB.id);
      expect(propBooks.totals.income).toBe(800);
    } finally {
      await db.query("DELETE FROM ledger_lines WHERE id = 'fa-jun-unassigned'");
      await db.query('DELETE FROM freeagent_connections WHERE entity_id = $1', [entB.id]);
    }
  });
});
