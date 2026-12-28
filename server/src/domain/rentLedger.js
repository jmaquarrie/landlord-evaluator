// Monthly rent ledger generation, statement/bank reconciliation, discrepancy detection,
// manual matching/waiving, and approval-gated arrears chasing.
import { audit } from './audit.js';
import { createApproval } from './approvals.js';
import { forbidden } from './access.js';
import { badRequest, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { setting } from './settings.js';
import { monthlyRent } from './tenancies.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const daysInMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const addMonthsYm = (ym, delta) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const addDaysIso = (iso, delta) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
const monthRange = (fromYm, toYm) => {
  const out = [];
  let cur = fromYm;
  let guard = 0;
  while (cur <= toYm && guard++ < 120) {
    out.push(cur);
    cur = addMonthsYm(cur, 1);
  }
  return out;
};

/**
 * Pure schedule generator: builds expected monthly rent entries for one tenancy
 * across [fromMonth, toMonth], applying pro-rata when start_on / ended_on fall mid-month.
 */
export function buildMonthlySchedule(tenancy, { fromMonth, toMonth, defaultAgentFeePct = 10 }) {
  if (!tenancy || tenancy.rent == null) return [];
  const baseMonthly = monthlyRent(tenancy);
  if (!baseMonthly || baseMonthly <= 0) return [];
  const feePctRaw = tenancy.custom?.agent_fee_pct;
  const feePct = Number.isFinite(Number(feePctRaw))
    ? Number(feePctRaw)
    : (tenancy.agent_contact_id ? Number(defaultAgentFeePct) || 0 : 0);

  const out = [];
  for (const ym of monthRange(fromMonth, toMonth)) {
    const dim = daysInMonth(ym);
    const monthStart = `${ym}-01`;
    const monthEnd = `${ym}-${String(dim).padStart(2, '0')}`;
    if (tenancy.start_on && tenancy.start_on > monthEnd) continue;
    if (tenancy.ended_on && tenancy.ended_on < monthStart) continue;

    const activeStart = tenancy.start_on && tenancy.start_on > monthStart ? tenancy.start_on : monthStart;
    const activeEnd = tenancy.ended_on && tenancy.ended_on < monthEnd ? tenancy.ended_on : monthEnd;
    const startDay = Number(activeStart.slice(8, 10));
    const endDay = Number(activeEnd.slice(8, 10));
    const activeDays = Math.max(0, endDay - startDay + 1);
    if (activeDays === 0) continue;

    const expected = activeDays < dim ? round2((baseMonthly * activeDays) / dim) : round2(baseMonthly);
    const agentFee = round2((expected * feePct) / 100);
    const dueDay = Math.min(Math.max(Number(tenancy.rent_due_day) || 1, 1), dim);
    const dueOn = `${ym}-${String(dueDay).padStart(2, '0')}`;
    out.push({
      period_month: ym,
      due_on: dueOn,
      expected_amount: expected,
      agent_fee_amount: agentFee,
      net_expected: round2(expected - agentFee),
    });
  }
  return out;
}

async function entityOnDate(db, propertyId, defaultEntityId, dateIso) {
  const row = (await db.query(
    `SELECT entity_id FROM property_ownership
      WHERE property_id = $1 AND owned_from <= $2 AND (owned_to IS NULL OR owned_to >= $2)
      ORDER BY owned_from DESC LIMIT 1`,
    [propertyId, dateIso],
  )).rows[0];
  return row?.entity_id || defaultEntityId;
}

function classifyStatus({ existingStatus, dueOn, asOf, graceDays, toleranceGbp, expected, received }) {
  if (existingStatus === 'waived') return 'waived';
  if (received >= expected - toleranceGbp && expected > 0) return 'paid';
  if (received > toleranceGbp) return 'part_paid';
  if (dueOn > asOf) return 'upcoming';
  const graceEnd = addDaysIso(dueOn, graceDays);
  return asOf > graceEnd ? 'arrears' : 'due';
}

function scopeEntityIds(requestedIds, access, mode = 'read') {
  if (!access || access.isOwner) return requestedIds || null;
  const allowed = mode === 'write' ? access.write : access.read;
  if (!allowed || !allowed.size) return [];
  if (!requestedIds) return [...allowed];
  return requestedIds.filter((id) => allowed.has(id));
}

/** Generate and reconcile rent ledger entries against statements, bank transactions and direct ledger lines. */
export async function syncRentLedger(db, { fromMonth, toMonth, propertyId = null, entityIds = null, asOf = today() } = {}, { actor = 'owner', access } = {}) {
  const cfg = {
    graceDays: 5,
    toleranceGbp: 1,
    defaultAgentFeePct: 10,
    unexplainedDeductionThresholdGbp: 25,
    ...((await setting(db, 'rent_ledger')) || {}),
  };
  const endYm = /^\d{4}-\d{2}$/.test(toMonth || '') ? toMonth : asOf.slice(0, 7);
  const startYm = /^\d{4}-\d{2}$/.test(fromMonth || '') ? fromMonth : addMonthsYm(endYm, -5);
  if (startYm > endYm) throw badRequest('fromMonth must be on or before toMonth');

  const scoped = scopeEntityIds(entityIds, access, 'write');
  if (Array.isArray(scoped) && !scoped.length) return { synced: 0, entries: [] };

  const params = [];
  const where = ["p.status <> 'sold'"];
  if (propertyId) { params.push(propertyId); where.push(`p.id = $${params.length}`); }
  if (scoped) { params.push(scoped); where.push(`p.entity_id = ANY($${params.length})`); }

  const tenancies = (await db.query(
    `SELECT t.*, p.entity_id AS property_entity_id, p.name AS property_name
       FROM tenancies t
       JOIN properties p ON p.id = t.property_id
      WHERE ${where.join(' AND ')}`,
    params,
  )).rows;

  const propIds = [...new Set(tenancies.map((t) => t.property_id))];
  if (!propIds.length) return { synced: 0, entries: [] };

  const stmtLines = (await db.query(
    `SELECT sl.*, s.period_start, s.period_end, s.stated_payout, s.status AS statement_status
       FROM statement_lines sl
       JOIN statements s ON s.id = sl.statement_id
      WHERE sl.property_id = ANY($1) AND sl.skip = false AND s.status <> 'rejected'`,
    [propIds],
  )).rows;

  const stmtIds = [...new Set(stmtLines.map((l) => l.statement_id))];
  const bankByStatement = new Map();
  if (stmtIds.length) {
    const btRows = (await db.query(
      'SELECT id, statement_id, amount, dated_on FROM bank_transactions WHERE statement_id = ANY($1)',
      [stmtIds],
    )).rows;
    for (const bt of btRows) {
      if (!bankByStatement.has(bt.statement_id)) bankByStatement.set(bt.statement_id, bt);
    }
  }

  const ledgerRent = (await db.query(
    `SELECT id, entity_id, property_id, date, amount, category
       FROM ledger_lines
      WHERE property_id = ANY($1) AND LOWER(category) = 'rent' AND amount > 0`,
    [propIds],
  )).rows;

  const existingRows = (await db.query(
    'SELECT * FROM rent_ledger_entries WHERE tenancy_id = ANY($1)',
    [tenancies.map((t) => t.id)],
  )).rows;
  const existingMap = new Map(existingRows.map((r) => [`${r.tenancy_id}:${r.period_month}`, r]));

  const schedules = tenancies.map((t) => buildMonthlySchedule(t, { fromMonth: startYm, toMonth: endYm, defaultAgentFeePct: cfg.defaultAgentFeePct }));
  // Statements and bank lines name the property, not the tenancy. Where two tenancies share a month
  // (rooms, or one ending as the next starts), each takes its part by the rent it owes.
  const owed = new Map();
  schedules.forEach((items, i) => items.forEach((item) => {
    const key = `${tenancies[i].property_id}:${item.period_month}`;
    owed.set(key, (owed.get(key) || 0) + item.expected_amount);
  }));

  let synced = 0;
  for (const [i, t] of tenancies.entries()) {
    const schedule = schedules[i];
    for (const item of schedule) {
      const entityId = await entityOnDate(db, t.property_id, t.property_entity_id, item.due_on);
      const prev = existingMap.get(`${t.id}:${item.period_month}`);
      const ym = item.period_month;

      const monthStmt = stmtLines.filter((l) => {
        if (l.property_id !== t.property_id) return false;
        const refDate = l.period_end || l.date || l.period_start;
        return refDate && String(refDate).slice(0, 7) === ym;
      });

      let received = 0;
      let agentFee = item.agent_fee_amount;
      let deductions = 0;
      let statementId = prev?.statement_id || null;
      let bankTxId = prev?.bank_transaction_id || null;
      let netReceived = 0;

      if (monthStmt.length) {
        received = round2(monthStmt.filter((l) => String(l.category).toLowerCase() === 'rent' && Number(l.amount) > 0).reduce((s, l) => s + Number(l.amount), 0));
        agentFee = round2(monthStmt.filter((l) => String(l.category).toLowerCase().includes('letting agent') && Number(l.amount) < 0).reduce((s, l) => s + Math.abs(Number(l.amount)), 0));
        deductions = round2(monthStmt.filter((l) => {
          const cat = String(l.category).toLowerCase();
          return !cat.includes('letting agent') && Number(l.amount) < 0;
        }).reduce((s, l) => s + Math.abs(Number(l.amount)), 0));
        statementId = monthStmt[0].statement_id;
        const bank = bankByStatement.get(statementId);
        if (bank) {
          bankTxId = bank.id;
          netReceived = round2(bank.amount);
        } else {
          netReceived = 0;
        }
      } else {
        const directRent = ledgerRent.filter((l) => l.property_id === t.property_id && String(l.date).slice(0, 7) === ym);
        received = round2(directRent.reduce((s, l) => s + Number(l.amount), 0));
        netReceived = received;
      }

      const part = item.expected_amount / owed.get(`${t.property_id}:${ym}`);
      if (part < 1) {
        [received, deductions, netReceived] = [received, deductions, netReceived].map((n) => round2(n * part));
        if (monthStmt.length) agentFee = round2(agentFee * part);
      }
      if (prev?.set_by_hand) received = Number(prev.received_amount);

      const netExpected = round2(item.expected_amount - agentFee - deductions);
      const flags = [];
      if (received > cfg.toleranceGbp && received < item.expected_amount - cfg.toleranceGbp) flags.push('short_paid');
      if (statementId && !bankTxId && asOf > addDaysIso(item.due_on, cfg.graceDays)) flags.push('missing_payout');
      if (deductions > Number(cfg.unexplainedDeductionThresholdGbp || 25)) flags.push('unexplained_deduction');
      if (received <= cfg.toleranceGbp && asOf > addDaysIso(item.due_on, cfg.graceDays) && prev?.status !== 'waived') flags.push('unpaid');
      if (prev?.set_by_hand && ['paid', 'waived'].includes(prev.status)) flags.length = 0;

      const status = prev?.set_by_hand ? prev.status : classifyStatus({
        existingStatus: prev?.status,
        dueOn: item.due_on,
        asOf,
        graceDays: Number(cfg.graceDays) || 5,
        toleranceGbp: Number(cfg.toleranceGbp) || 1,
        expected: item.expected_amount,
        received,
      });

      const id = prev?.id || newId();
      await db.query(
        `INSERT INTO rent_ledger_entries (
           id, entity_id, property_id, tenancy_id, period_month, due_on,
           expected_amount, received_amount, agent_fee_amount, deductions_amount,
           net_expected, net_received, status, discrepancy_flags,
           statement_id, bank_transaction_id, notes
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10,
           $11, $12, $13, $14::jsonb,
           $15, $16, $17
         )
         ON CONFLICT (tenancy_id, period_month) DO UPDATE SET
           entity_id = EXCLUDED.entity_id,
           due_on = EXCLUDED.due_on,
           expected_amount = EXCLUDED.expected_amount,
           received_amount = EXCLUDED.received_amount,
           agent_fee_amount = EXCLUDED.agent_fee_amount,
           deductions_amount = EXCLUDED.deductions_amount,
           net_expected = EXCLUDED.net_expected,
           net_received = EXCLUDED.net_received,
           status = EXCLUDED.status,
           discrepancy_flags = EXCLUDED.discrepancy_flags,
           statement_id = COALESCE(EXCLUDED.statement_id, rent_ledger_entries.statement_id),
           bank_transaction_id = COALESCE(EXCLUDED.bank_transaction_id, rent_ledger_entries.bank_transaction_id),
           updated_at = now()`,
        [
          id, entityId, t.property_id, t.id, ym, item.due_on,
          item.expected_amount, received, agentFee, deductions,
          netExpected, netReceived, status, JSON.stringify(flags),
          statementId, bankTxId, prev?.notes || null,
        ],
      );
      synced++;
    }
  }

  await audit(db, { actor, action: 'rent_ledger_sync', recordType: 'rent_ledger', recordId: `${startYm}:${endYm}`, after: { synced, propertyId } });
  const listed = await listRentLedger(db, { entityIds, propertyId, fromMonth: startYm, toMonth: endYm }, { access });
  return { synced, ...listed };
}

/** Query rent ledger entries with summary totals and entity access checks. */
export async function listRentLedger(db, { entityIds = null, propertyId = null, status = null, fromMonth = null, toMonth = null } = {}, { access } = {}) {
  const scoped = scopeEntityIds(entityIds, access, 'read');
  if (Array.isArray(scoped) && !scoped.length) {
    return { summary: { expected: 0, received: 0, arrears: 0, unpaidCount: 0, discrepancyCount: 0 }, entries: [] };
  }

  const params = [];
  const where = ['1=1'];
  if (scoped) { params.push(scoped); where.push(`r.entity_id = ANY($${params.length})`); }
  if (propertyId) { params.push(propertyId); where.push(`r.property_id = $${params.length}`); }
  if (fromMonth) { params.push(fromMonth); where.push(`r.period_month >= $${params.length}`); }
  if (toMonth) { params.push(toMonth); where.push(`r.period_month <= $${params.length}`); }

  const rows = (await db.query(
    `SELECT r.*, p.name AS property_name, e.name AS entity_name, t.tenants, t.agent_contact_id
       FROM rent_ledger_entries r
       JOIN properties p ON p.id = r.property_id
       JOIN entities e ON e.id = r.entity_id
       JOIN tenancies t ON t.id = r.tenancy_id
      WHERE ${where.join(' AND ')}
      ORDER BY r.period_month DESC, p.name ASC`,
    params,
  )).rows;

  const entries = rows.map((r) => ({
    ...r,
    expected_amount: Number(r.expected_amount),
    received_amount: Number(r.received_amount),
    agent_fee_amount: Number(r.agent_fee_amount),
    deductions_amount: Number(r.deductions_amount),
    net_expected: Number(r.net_expected),
    net_received: Number(r.net_received),
    discrepancy_flags: Array.isArray(r.discrepancy_flags) ? r.discrepancy_flags : [],
    variance: round2(Number(r.received_amount) - Number(r.expected_amount)),
  }));

  const expected = round2(entries.filter((e) => e.status !== 'waived').reduce((s, e) => s + e.expected_amount, 0));
  const received = round2(entries.filter((e) => e.status !== 'waived').reduce((s, e) => s + e.received_amount, 0));
  const arrears = round2(entries.filter((e) => ['arrears', 'part_paid'].includes(e.status)).reduce((s, e) => s + Math.max(0, e.expected_amount - e.received_amount), 0));
  const unpaidCount = entries.filter((e) => ['arrears', 'part_paid'].includes(e.status)).length;
  const discrepancyCount = entries.filter((e) => e.discrepancy_flags.length > 0).length;

  let filtered = entries;
  if (status === 'arrears_open') filtered = entries.filter((e) => ['arrears', 'part_paid', 'due'].includes(e.status));
  else if (status === 'discrepancies') filtered = entries.filter((e) => e.discrepancy_flags.length > 0);
  else if (status) filtered = entries.filter((e) => e.status === status);

  return {
    summary: { expected, received, arrears, unpaidCount, discrepancyCount },
    entries: filtered,
  };
}

/** Manually update a rent ledger entry (waive, mark received, link statement/bank, notes). */
export async function updateRentEntry(db, id, patch = {}, { actor = 'owner', access } = {}) {
  const existing = (await db.query('SELECT * FROM rent_ledger_entries WHERE id = $1', [id])).rows[0];
  if (!existing) throw notFound('Rent ledger entry not found');
  if (access && !access.isOwner && !access.write.has(existing.entity_id)) throw forbidden();

  const allowedStatuses = new Set(['upcoming', 'due', 'paid', 'part_paid', 'arrears', 'waived']);
  const nextStatus = patch.status !== undefined ? patch.status : existing.status;
  if (!allowedStatuses.has(nextStatus)) throw badRequest('Invalid rent ledger status');

  const nextReceived = patch.received_amount !== undefined ? round2(patch.received_amount) : patch.status === 'paid' ? Number(existing.expected_amount) : Number(existing.received_amount);
  // 'due' hands it back to the sync. A note alone changes nothing.
  const byHand = patch.status === undefined && patch.received_amount === undefined ? existing.set_by_hand : patch.status !== 'due';
  const nextStatement = patch.statement_id !== undefined ? (patch.statement_id || null) : existing.statement_id;
  const nextBank = patch.bank_transaction_id !== undefined ? (patch.bank_transaction_id || null) : existing.bank_transaction_id;
  const nextNotes = patch.notes !== undefined ? (patch.notes || null) : existing.notes;
  const flags = nextStatus === 'paid' || nextStatus === 'waived' ? [] : (Array.isArray(existing.discrepancy_flags) ? existing.discrepancy_flags : []);

  const { rows } = await db.query(
    `UPDATE rent_ledger_entries
        SET status = $2,
            received_amount = $3,
            statement_id = $4,
            bank_transaction_id = $5,
            notes = $6,
            discrepancy_flags = $7::jsonb,
            set_by_hand = $8,
            updated_at = now()
      WHERE id = $1
      RETURNING *`,
    [id, nextStatus, nextReceived, nextStatement, nextBank, nextNotes, JSON.stringify(flags), byHand],
  );
  await audit(db, { actor, action: 'update', recordType: 'rent_ledger_entry', recordId: id, before: existing, after: rows[0] });
  return rows[0];
}

/** Queue an email approval chasing short/unpaid rent or a missing letting agent payout. */
export async function proposeArrearsChase(db, id, { actor = 'owner', access, notify = null } = {}) {
  const row = (await db.query(
    `SELECT r.*, p.name AS property_name, t.tenants, t.agent_contact_id, c.name AS agent_name, c.email AS agent_email
       FROM rent_ledger_entries r
       JOIN properties p ON p.id = r.property_id
       JOIN tenancies t ON t.id = r.tenancy_id
       LEFT JOIN contacts c ON c.id = t.agent_contact_id
      WHERE r.id = $1`,
    [id],
  )).rows[0];
  if (!row) throw notFound('Rent ledger entry not found');
  if (access && !access.isOwner && !access.write.has(row.entity_id)) throw forbidden();

  if (!row.agent_email) throw badRequest('There is nobody to send this to. Add the letting agent, with an email address, to the tenancy first.');

  const shortfall = round2(Math.max(0, Number(row.expected_amount) - Number(row.received_amount)));
  const recipient = row.agent_name || (row.tenants || []).join(', ') || 'letting agent';
  const subject = `Rent update requested: ${row.property_name} (${row.period_month})`;
  const body = `Hi ${recipient},\n\nCould you please check the rent for ${row.property_name} for ${row.period_month}? Our ledger shows £${Number(row.expected_amount).toFixed(2)} expected and £${Number(row.received_amount).toFixed(2)} recorded (shortfall £${shortfall.toFixed(2)}).\n\nThanks!`;

  return createApproval(db, {
    kind: 'email',
    executor: 'n8n',
    entity_id: row.entity_id,
    record_type: 'property',
    record_id: row.property_id,
    title: `Chase rent for ${row.property_name} (${row.period_month})`,
    summary: `£${shortfall.toFixed(2)} outstanding · ${recipient}`,
    payload: {
      action: 'send_email',
      to: row.agent_email || null,
      subject,
      body,
      rent_ledger_entry_id: row.id,
      property_id: row.property_id,
    },
  }, { actor, notify });
}
