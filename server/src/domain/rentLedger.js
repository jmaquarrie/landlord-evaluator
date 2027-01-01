import { addMonthsYm } from '../../../src/lib/ukDate.js';
// Monthly rent ledger generation, statement/bank reconciliation, discrepancy detection,
// manual matching/waiving, and approval-gated arrears chasing.
import { operatingProfile } from '../../../src/lib/propertyOperations.js';
import { booksWhere } from './ledgerPolicy.js';
import { audit } from './audit.js';
import { forbidden } from './access.js';
import { createHash } from 'node:crypto';
import { badRequest, conflict, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { setting } from './settings.js';
import { monthlyRent } from './tenancies.js';
import { ownerOn } from './records.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const daysInMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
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
    const dueOn = `${ym}-${String(Math.max(startDay, dueDay)).padStart(2, '0')}`;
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

// Cumulative rounding gives the final recipient the residual penny.
function shareOf(total, before, weight, sum) {
  if (!sum) return 0;
  return round2(round2(total * (before + weight) / sum) - round2(total * before / sum));
}

function grouped(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const k = key(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  return groups;
}

function classifyStatus({ existingStatus, dueOn, asOf, graceDays, toleranceGbp, expected, received }) {
  if (existingStatus === 'waived') return 'waived';
  if (received >= expected - toleranceGbp && expected > 0) return 'paid';
  if (dueOn > asOf) return 'upcoming';
  if (received > toleranceGbp) return 'part_paid';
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

/**
 * SQL for "rent is really owed for this month": `r` the entry, `t` its tenancy, `p` its property (F-626). Nothing is
 * owed for a month nobody lived there, unless money came in or a person said something about it.
 */
export const RENT_EXPECTED = `(r.received_amount > 0 OR r.set_by_hand OR NOT (
  coalesce(to_char(t.start_on, 'YYYY-MM') > r.period_month, false) OR coalesce(to_char(t.ended_on, 'YYYY-MM') < r.period_month, false)
  OR ((t.ended_on IS NULL OR t.ended_on >= CURRENT_DATE) AND (t.status = 'ended' OR p.status IN ('void', 'refurb') OR (t.status = 'upcoming' AND t.start_on IS NULL)))))`;

/** Nobody lives there now, and no past date says since when. So a month counts only if rent came in for it. */
const emptyNow = (t, asOf) => (!t.ended_on || t.ended_on >= asOf)
  && (t.status === 'ended' || ['void', 'refurb'].includes(t.property_status) || (t.status === 'upcoming' && !t.start_on));

const moneyFlags = ({ received, expected, dueOn, asOf, graceDays, tolerance }) => [
  received > expected + Number(tolerance) && 'overpaid',
  asOf >= dueOn && received > tolerance && received < expected - tolerance && 'short_paid',
  received <= tolerance && asOf > addDaysIso(dueOn, graceDays) && 'unpaid',
].filter(Boolean);

const rentSettings = async (db) => ({ graceDays: 5, toleranceGbp: 1, defaultAgentFeePct: 10, unexplainedDeductionThresholdGbp: 25, ...((await setting(db, 'rent_ledger')) || {}) });

/** Generate and reconcile rent ledger entries against statements, bank transactions and direct ledger lines. */
export function syncRentLedger(db, options, context) {
  return db.transaction((tx) => reconcile(tx, options, context));
}

async function reconcile(db, { preview = false, revision = null, fromMonth, toMonth, propertyId = null, entityIds = null, asOf = today() } = {}, { actor = 'owner', access } = {}) {
  const cfg = await rentSettings(db);
  const endYm = /^\d{4}-\d{2}$/.test(toMonth || '') ? toMonth : asOf.slice(0, 7);
  const [ey, em] = endYm.split('-').map(Number);
  const fyStartYm = `${em >= 4 ? ey : ey - 1}-04`;
  const startYm = /^\d{4}-\d{2}$/.test(fromMonth || '') ? fromMonth : fyStartYm;
  if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(startYm) || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(endYm)
      || endYm >= addMonthsYm(startYm, 120)) throw badRequest('Choose valid months up to ten years apart.');
  if (startYm > endYm) throw badRequest('fromMonth must be on or before toMonth');

  const empty = () => {
    if (revision) throw conflict('The rent schedule has changed. Review the figures again.');
    return { synced: 0, entries: [], changes: [], gone: [], from: startYm, to: endYm };
  };
  const scoped = scopeEntityIds(entityIds, access, 'write');
  if (Array.isArray(scoped) && !scoped.length) return empty();

  const params = [];
  const where = ["p.status <> 'sold'"];
  if (propertyId) { params.push(propertyId); where.push(`p.id = $${params.length}`); }
  if (scoped) { params.push(scoped); where.push(`p.entity_id = ANY($${params.length})`); }

  const tenancies = (await db.query(
    `SELECT t.*, p.entity_id AS property_entity_id, p.name AS property_name, p.status AS property_status
       FROM tenancies t
       JOIN properties p ON p.id = t.property_id
      WHERE ${where.join(' AND ')} ORDER BY t.id ${preview ? '' : 'FOR UPDATE OF t'}`,
    params,
  )).rows;

  const propIds = [...new Set(tenancies.map((t) => t.property_id))];
  if (!propIds.length) return empty();

  const from = startYm + '-01';
  const until = addMonthsYm(endYm, 1) + '-01';
  const ownership = grouped((await db.query(
    'SELECT * FROM property_ownership WHERE property_id = ANY($1) ORDER BY owned_from DESC', [propIds],
  )).rows, (o) => o.property_id);

  const stmtLines = (await db.query(
    `SELECT sl.*, coalesce(sl.date, s.period_end, s.period_start) AS rent_date
       FROM statement_lines sl JOIN statements s ON s.id = sl.statement_id
      WHERE sl.property_id = ANY($1) AND sl.skip = false AND s.status <> 'rejected'
        AND coalesce(sl.date, s.period_end, s.period_start) >= $2
        AND coalesce(sl.date, s.period_end, s.period_start) < $3 ORDER BY sl.statement_id, sl.id`,
    [propIds, from, until],
  )).rows;
  const byMonth = grouped(stmtLines, (l) => l.property_id + ':' + l.rent_date.slice(0, 7));
  const stmtIds = [...new Set(stmtLines.map((l) => l.statement_id))];
  const payouts = new Map();
  if (stmtIds.length) {
    // Calculate weights across the entire statement, even for a one-property sync.
    const weights = (await db.query(
      `SELECT sl.statement_id, sl.property_id, to_char(coalesce(sl.date,s.period_end,s.period_start),'YYYY-MM') AS ym,
              greatest(0,sum(sl.amount)) AS weight
         FROM statement_lines sl JOIN statements s ON s.id=sl.statement_id
        WHERE sl.statement_id=ANY($1) AND NOT sl.skip AND sl.property_id IS NOT NULL
        GROUP BY 1,2,3 ORDER BY 1,2,3`, [stmtIds],
    )).rows;
    const banks = grouped((await db.query(
      'SELECT id, statement_id, entity_id, amount FROM bank_transactions WHERE statement_id = ANY($1) ORDER BY id',
      [stmtIds],
    )).rows, (b) => b.statement_id);
    for (const [id, rows] of grouped(weights, (r) => r.statement_id)) {
      const sum = rows.reduce((s, r) => s + Number(r.weight), 0);
      const shared = rows.filter(r => Number(r.weight) > 0).length > 1;
      let before = 0;
      for (const r of rows) {
        payouts.set([id, r.property_id, r.ym].join(':'), (banks.get(id) || []).map((b) => ({
          ...b, shared, amount: shareOf(b.amount, before, Number(r.weight), sum),
        })));
        before += Number(r.weight);
      }
    }
  }

  const direct = grouped((await db.query(
    `SELECT l.id, l.entity_id, l.property_id, l.date, l.amount
       FROM ledger_lines l
      WHERE l.property_id = ANY($1) AND l.amount > 0 AND l.capital_or_revenue IS DISTINCT FROM 'capital'
        AND l.category ~* '\\mrent' AND (l.flow IS NULL OR l.flow = 'income') -- as in rentSince(): "Rent" or "Rental income"
        AND COALESCE(l.source, '') <> 'rent_ledger'
        AND l.date >= $2 AND l.date < $3 AND ${booksWhere('l')}
        AND NOT EXISTS (SELECT 1 FROM rent_ledger_entries r WHERE r.ledger_line_id=l.id)`,
    [propIds, from, until],
  )).rows, (l) => [l.entity_id, l.property_id, l.date.slice(0, 7)].join(':'));

  const existingRows = (await db.query(
    `SELECT * FROM rent_ledger_entries WHERE tenancy_id = ANY($1) AND period_month BETWEEN $2 AND $3 ORDER BY id ${preview ? '' : 'FOR UPDATE'}`,
    [tenancies.map((t) => t.id), startYm, endYm],
  )).rows;
  const existingMap = new Map(existingRows.map((r) => [`${r.tenancy_id}:${r.period_month}`, r]));

  const profiles = await setting(db,'property_operations');
  const schedules = tenancies.map((t) => {
    const profile = operatingProfile(profiles,t.property_entity_id,t.property_id);
    const tenancy = profile.fee != null && t.custom?.agent_fee_pct == null ? {...t,custom:{...t.custom,agent_fee_pct:profile.fee}} : t;
    return buildMonthlySchedule(tenancy, { fromMonth: startYm, toMonth: endYm, defaultAgentFeePct: profile.fee ?? cfg.defaultAgentFeePct });
  });
  // Statements and bank lines name the property, not the tenancy. Where two tenancies share a month
  // (rooms, or one ending as the next starts), each takes its part by the rent it owes.
  const owed = new Map();
  schedules.forEach((items, i) => items.forEach((item) => {
    const key = `${tenancies[i].property_id}:${item.period_month}`;
    item.before = owed.get(key) || 0;
    owed.set(key, (owed.get(key) || 0) + item.expected_amount);
  }));

  // Entries made before a tenancy's dates changed, with nothing paid and nothing said about them.
  const untouched = (r) => !r.set_by_hand && !r.notes && !r.ledger_line_id && !r.bank_transaction_id
    && !Number(r.received_amount) && !Number(r.net_received) && r.status !== 'waived';
  const wanted = new Set(schedules.flatMap((items, i) => items.map((item) => `${tenancies[i].id}:${item.period_month}`)));
  const gone = existingRows.filter((r) => (!scoped || scoped.includes(r.entity_id)) && r.period_month >= startYm && r.period_month <= endYm && !wanted.has(`${r.tenancy_id}:${r.period_month}`) && untouched(r)).map((r) => r.id);

  const entries = [];
  const changes = [];
  const writes = [];
  let synced = 0;
  for (const [i, t] of tenancies.entries()) {
    const schedule = schedules[i];
    for (const item of schedule) {
      const entityId = ownership.get(t.property_id)?.find((o) => o.owned_from <= item.due_on && (!o.owned_to || o.owned_to >= item.due_on))?.entity_id || t.property_entity_id;
      if (scoped && !scoped.includes(entityId)) continue;
      const prev = existingMap.get(`${t.id}:${item.period_month}`);
      if (prev && scoped && !scoped.includes(prev.entity_id)) continue;
      const ym = item.period_month;

      const key = t.property_id + ':' + ym;
      const monthStmt = byMonth.get(key) || [];
      const directRent = direct.get(entityId + ':' + key) || [];
      const statementIds = [...new Set(monthStmt.map((l) => l.statement_id))];
      const matched = statementIds.map((id) => (payouts.get(id + ':' + key) || []).filter((b) => b.entity_id === entityId));
      const missing = matched.some((rows) => !rows.length);
      const banks = matched.flat();
      let received = 0;
      let agentFee = item.agent_fee_amount;
      let deductions = 0;
      const statementId = statementIds.length === 1 ? statementIds[0] : null;
      const bankTxId = banks.length === 1 ? banks[0].id : null;
      let netReceived = 0;

      if (monthStmt.length) {
        received = round2(monthStmt.filter((l) => String(l.category).toLowerCase() === 'rent' && Number(l.amount) > 0).reduce((s, l) => s + Number(l.amount), 0));
        agentFee = round2(monthStmt.filter((l) => String(l.category).toLowerCase().includes('letting agent') && Number(l.amount) < 0).reduce((s, l) => s + Math.abs(Number(l.amount)), 0));
        deductions = round2(monthStmt.filter((l) => {
          const cat = String(l.category).toLowerCase();
          return !cat.includes('letting agent') && Number(l.amount) < 0;
        }).reduce((s, l) => s + Math.abs(Number(l.amount)), 0));
        netReceived = round2(banks.reduce((s, b) => s + b.amount, 0));
      }
      const usedDirect = !received && directRent.length > 0;
      if (!received) {
        received = round2(directRent.reduce((s, l) => s + Number(l.amount), 0));
        if (!monthStmt.length) netReceived = received;
      }

      const split = (n) => shareOf(n, item.before, item.expected_amount, owed.get(key));
      [received, deductions, netReceived] = [received, deductions, netReceived].map(split);
      if (monthStmt.length) agentFee = split(agentFee);
      if (prev?.set_by_hand) received = Number(prev.received_amount);

      if (received <= 0 && emptyNow(t, asOf) && (!prev || untouched(prev))) {
        if (prev) gone.push(prev.id);
        continue;
      }

      const netExpected = round2(item.expected_amount - agentFee - deductions);
      const flags = [];
      if (missing && !prev?.ledger_line_id && asOf > addDaysIso(item.due_on, cfg.graceDays)) flags.push('missing_payout');
      // Compare the bank share with the signed statement balance, not contracted rent.
      // A tenant shortfall and a missing transfer from the agent are separate issues.
      const statementNet = split(round2(monthStmt.reduce((sum, line) => sum + Number(line.amount), 0)));
      if (banks.length && !missing && Math.abs(round2(netReceived - statementNet)) > Number(cfg.toleranceGbp)) {
        flags.push('payout_mismatch');
      }
      if (deductions > Number(cfg.unexplainedDeductionThresholdGbp ?? 25)) flags.push('unexplained_deduction');
      flags.push(...moneyFlags({ received, expected: item.expected_amount, dueOn: item.due_on, asOf, graceDays: cfg.graceDays, tolerance: cfg.toleranceGbp }).filter((f) => f !== 'unpaid' || prev?.status !== 'waived'));
      if (prev?.status === 'waived') flags.length = 0;
      else if (prev?.set_by_hand && prev.status === 'paid') {
        // A manual payment settles the tenant balance, not a conflicting agent transfer.
        const checks = flags.filter(f => f === 'payout_mismatch' || f === 'overpaid');
        flags.splice(0, flags.length, ...checks);
      }

      // What a person said was paid stays, but whether it is late moves on with the date.
      const status = prev?.set_by_hand && ['paid', 'waived'].includes(prev.status) ? prev.status : classifyStatus({
        existingStatus: prev?.status,
        dueOn: item.due_on,
        asOf,
        graceDays: Number(cfg.graceDays ?? 5),
        toleranceGbp: Number(cfg.toleranceGbp ?? 1),
        expected: item.expected_amount,
        received,
      });

      const values = { entity_id: entityId, due_on: item.due_on, expected_amount: item.expected_amount,
        received_amount: received, agent_fee_amount: agentFee, deductions_amount: deductions, net_expected: netExpected,
        net_received: netReceived, status, discrepancy_flags: flags, statement_id: statementId, bank_transaction_id: bankTxId };
      const changed = !prev || Object.entries(values).some(([k, v]) => JSON.stringify(prev[k]) !== JSON.stringify(v));
      if (preview || revision) {
        const before = prev && Object.fromEntries(Object.keys(values).map(k => [k, prev[k]]));
        const row = { tenancy_id: t.id, id: prev?.id, property_id: t.property_id, property_name: t.property_name,
          period_month: ym, before, after: values, manual: Boolean(prev?.set_by_hand),
          evidence: prev?.set_by_hand ? 'manual' : statementIds.length && !usedDirect ? 'statement'
            : statementIds.length ? 'mixed' : directRent.length ? 'books' : 'schedule',
          statement_net: monthStmt.length ? statementNet : null,
          shared: banks.some(b => b.shared) || item.expected_amount < owed.get(key) };
        if (preview) entries.push(row);
        if (changed) changes.push(row);
      }
      if (preview) continue;
      if (changed) {
        writes.push([prev?.id || newId(), entityId, t.property_id, t.id, ym, item.due_on,
          item.expected_amount, received, agentFee, deductions, netExpected, netReceived, status, JSON.stringify(flags),
          statementId, bankTxId, prev?.notes || null]);
      }
      synced++;
    }
  }

  if (preview || revision) {
    const removed = new Set(gone);
    const names = new Map(tenancies.map(t => [t.id, t.property_name]));
    for (const r of existingRows) {
      if (!removed.has(r.id)) continue;
      changes.push({ id: r.id, tenancy_id: r.tenancy_id, property_id: r.property_id,
        property_name: names.get(r.tenancy_id), period_month: r.period_month,
        before: { expected_amount: r.expected_amount, received_amount: r.received_amount, status: r.status,
          due_on: r.due_on, entity_id: r.entity_id, net_received: r.net_received }, after: null });
    }
    // Compare exactly what the user reviewed with the values about to be written under lock.
    const fingerprint = createHash('sha256').update(JSON.stringify([startYm, endYm, asOf, entityIds, propertyId, changes])).digest('hex');
    if (preview) return { entries, gone, changes, from: startYm, to: endYm, revision: fingerprint };
    if (revision !== fingerprint) throw conflict('The rent schedule or evidence has changed. Review the figures again.');
  }
  // Keep parameter counts bounded and leave unchanged rows (including their timestamps) alone.
  for (let offset = 0; offset < writes.length; offset += 200) {
    const batch = writes.slice(offset, offset + 200);
    const tuples = batch.map((row, i) => '(' + row.map((_, j) => '$' + (i * row.length + j + 1)).join(',') + ')');
    await db.query(
        `INSERT INTO rent_ledger_entries (
           id, entity_id, property_id, tenancy_id, period_month, due_on,
           expected_amount, received_amount, agent_fee_amount, deductions_amount,
           net_expected, net_received, status, discrepancy_flags,
           statement_id, bank_transaction_id, notes
         ) VALUES ${tuples.join(',')}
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
           statement_id = EXCLUDED.statement_id,
           bank_transaction_id = EXCLUDED.bank_transaction_id,
           updated_at = now()`, batch.flat(),
    );
  }
  if (gone.length) {
    await db.query('DELETE FROM rent_ledger_entries WHERE id = ANY($1)', [gone]);
    await db.query(
      "DELETE FROM ledger_lines WHERE source = 'rent_ledger' AND external_ref = ANY($1)",
      [gone.map((id) => 'rent_ledger:' + id)],
    );
  }
  await audit(db, { actor, action: 'rent_ledger_sync', recordType: 'rent_ledger', recordId: `${startYm}:${endYm}`, after: { synced, propertyId, changed: writes.length, removed: gone.length } });
  if (revision) return { changed: writes.length, removed: gone.length };
  const listed = await listRentLedger(db, { asOf, entityIds, propertyId, fromMonth: startYm, toMonth: endYm }, { access });
  return { synced, changed: writes.length, removed: gone.length, ...listed };
}

/** Query rent ledger entries with summary totals and entity access checks. */
export async function listRentLedger(db, { asOf = today(), entityIds = null, propertyId = null, status = null, fromMonth = null, toMonth = null } = {}, { access } = {}) {
  const scoped = scopeEntityIds(entityIds, access, 'read');
  if (Array.isArray(scoped) && !scoped.length) {
    return { summary: { expected: 0, received: 0, arrears: 0, unpaidCount: 0, discrepancyCount: 0 }, entries: [] };
  }

  const params = [];
  const where = [RENT_EXPECTED];
  if (scoped) { params.push(scoped); where.push(`r.entity_id = ANY($${params.length})`); }
  if (propertyId) { params.push(propertyId); where.push(`r.property_id = $${params.length}`); }
  if (fromMonth) { params.push(fromMonth); where.push(`r.period_month >= $${params.length}`); }
  if (toMonth) { params.push(toMonth); where.push(`r.period_month <= $${params.length}`); }

  const rows = (await db.query(
    `SELECT r.*, p.name AS property_name, e.name AS entity_name, t.tenants, t.agent_contact_id,
            l.date AS line_date, l.description AS line_description,
            fc.entity_id IS NOT NULL AS freeagent_connected,
            ml.id AS mirrored_line_id
       FROM rent_ledger_entries r
       LEFT JOIN ledger_lines l ON l.id = r.ledger_line_id
       LEFT JOIN freeagent_connections fc ON fc.entity_id = r.entity_id
       LEFT JOIN ledger_lines ml ON ml.entity_id = r.entity_id AND ml.source = 'rent_ledger' AND ml.external_ref = 'rent_ledger:' || r.id
       JOIN properties p ON p.id = r.property_id
       JOIN entities e ON e.id = r.entity_id
       JOIN tenancies t ON t.id = r.tenancy_id
      WHERE ${where.join(' AND ')}
      ORDER BY r.period_month DESC, p.name ASC`,
    params,
  )).rows;

  const cfg = await rentSettings(db);
  const asOfDate = asOf;
  const entries = rows.map((r) => ({
    overdue: ['arrears', 'part_paid', 'due'].includes(r.status) && asOfDate > addDaysIso(r.due_on, Number(cfg.graceDays)),
    ...r,
    freeagent_connected: Boolean(r.freeagent_connected),
    mirrored_to_books: Boolean(r.mirrored_line_id),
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
  const arrears = round2(entries.filter((e) => e.overdue).reduce((s, e) => s + Math.max(0, e.expected_amount - e.received_amount), 0));
  const unpaidCount = entries.filter((e) => e.overdue).length;
  const discrepancyCount = entries.filter((e) => e.discrepancy_flags.length > 0).length;

  let filtered = entries;
  if (status === 'arrears_open') filtered = entries.filter((e) => ['arrears', 'part_paid', 'due'].includes(e.status));
  else if (status === 'discrepancies') filtered = entries.filter((e) => e.discrepancy_flags.length > 0);
  else if (status) filtered = entries.filter((e) => e.status === status);

  return {
    tolerance: Number(cfg.toleranceGbp),
    summary: { expected, received, arrears, unpaidCount, discrepancyCount },
    entries: filtered,
  };
}

async function rentEntry(db, id, access, mode) {
  const row = (await db.query('SELECT * FROM rent_ledger_entries WHERE id = $1', [id])).rows[0];
  if (!row) throw notFound('Rent ledger entry not found');
  if (access && !access.isOwner && !access[mode].has(row.entity_id)) throw forbidden();
  return row;
}

// Money in for the same owner, for this property or none, that no other month's rent has been tied to.
const LINE_FOR_RENT = `l.entity_id = $1 AND l.amount > 0 AND (l.property_id = $2 OR l.property_id IS NULL)
  AND COALESCE(l.source, '') <> 'rent_ledger'
  AND NOT EXISTS (SELECT 1 FROM rent_ledger_entries o WHERE o.ledger_line_id = l.id AND o.id <> $3)`;

async function rentLine(db, entry, lineId) {
  const line = (await db.query(`SELECT l.id, l.amount FROM ledger_lines l WHERE ${LINE_FOR_RENT} AND l.id = $4`, [entry.entity_id, entry.property_id, entry.id, String(lineId)])).rows[0];
  if (!line) throw badRequest('That transaction can’t be used for this rent. It may be tied to another month, or to another property.');
  return line;
}

/** Transactions this month's rent could be, likeliest first: this property's own, then the closest amount. */
export async function rentLines(db, id, { access } = {}) {
  const entry = await rentEntry(db, id, access, 'read');
  const from = `${addMonthsYm(entry.period_month, -1)}-15`;
  const to = `${addMonthsYm(entry.period_month, 2)}-15`;
  const { rows } = await db.query(
    `SELECT l.id, l.date, l.description, l.category, l.amount FROM ledger_lines l
      WHERE ${LINE_FOR_RENT} AND (l.id = $4 OR l.date BETWEEN $5 AND $6)
      ORDER BY (l.id = $4) DESC NULLS LAST, (l.property_id IS NOT NULL) DESC, abs(l.amount - $7), abs(l.date - $8::date) LIMIT 50`,
    [entry.entity_id, entry.property_id, entry.id, entry.ledger_line_id, from, to, entry.expected_amount, entry.due_on],
  );
  return rows.map((l) => ({ ...l, amount: Number(l.amount) }));
}

/**
 * Change an entry by hand: waive it, say what was received, tie it to a transaction (which gives the amount, unless one
 * is given too), or add a note. For entities without FreeAgent connected, unlinked manual receipts mirror into
 * `ledger_lines` (`source = 'rent_ledger'`) so Finance reports reflect them until FreeAgent connects. For linked
 * unassigned transactions whose ownership matches, tags `property_id` on the transaction.
 */
export async function updateRentEntry(db, id, patch = {}, { actor = 'owner', access } = {}) {
  const existing = await rentEntry(db, id, access, 'write');

  const line = patch.ledger_line_id ? await rentLine(db, existing, patch.ledger_line_id) : null;
  const given = patch.received_amount ?? (line ? line.amount : undefined);
  if (given !== undefined && !(typeof given !== 'boolean' && given !== '' && Number.isFinite(Number(given)) && Number(given) >= 0 && Number(given) < 1e8)) throw badRequest('Enter what was received, in pounds.');
  const received = given !== undefined ? round2(given) : patch.status === 'paid' ? Number(existing.expected_amount) : Number(existing.received_amount);

  // An amount on its own says how much of the rent has been paid.
  const cfg = await rentSettings(db);
  const money = { received, expected: Number(existing.expected_amount), dueOn: existing.due_on, asOf: today(), graceDays: Number(cfg.graceDays ?? 5) };
  const nextStatus = patch.status ?? (given !== undefined ? classifyStatus({ ...money, toleranceGbp: Number(cfg.toleranceGbp ?? 1) }) : existing.status);
  if (!['upcoming', 'due', 'paid', 'part_paid', 'arrears', 'waived'].includes(nextStatus)) throw badRequest('Invalid rent ledger status');

  // 'due' hands it back to the sync, so it lets go of its transaction too. A note alone changes nothing.
  const byHand = patch.status === undefined && given === undefined ? existing.set_by_hand : patch.status !== 'due';
  const nextLine = patch.status === 'due' ? null : patch.ledger_line_id !== undefined ? (patch.ledger_line_id || null) : existing.ledger_line_id;
  const nextStatement = patch.statement_id !== undefined ? (patch.statement_id || null) : existing.statement_id;
  const nextBank = patch.bank_transaction_id !== undefined ? (patch.bank_transaction_id || null) : existing.bank_transaction_id;
  const nextNotes = patch.notes !== undefined ? (patch.notes || null) : existing.notes;
  const before = Array.isArray(existing.discrepancy_flags) ? existing.discrepancy_flags : [];
  const flags = nextStatus === 'waived' ? []
    : nextStatus === 'paid' ? [...before.filter(f => f === 'payout_mismatch'),
      ...moneyFlags({ ...money, tolerance: Number(cfg.toleranceGbp) }).filter(f => f === 'overpaid')]
    : given === undefined ? before
      : [...before.filter((f) => !['short_paid', 'unpaid', 'overpaid'].includes(f) && !(f === 'missing_payout' && nextLine)), ...moneyFlags({ ...money, tolerance: Number(cfg.toleranceGbp ?? 1) })];

  const { rows } = await db.query(
    `UPDATE rent_ledger_entries
        SET status = $2,
            received_amount = $3,
            statement_id = $4,
            bank_transaction_id = $5,
            notes = $6,
            discrepancy_flags = $7::jsonb,
            set_by_hand = $8,
            ledger_line_id = $9,
            updated_at = now()
      WHERE id = $1
      RETURNING *`,
    [id, nextStatus, received, nextStatement, nextBank, nextNotes, JSON.stringify(flags), byHand, nextLine],
  );
  await audit(db, { actor, action: 'update', recordType: 'rent_ledger_entry', recordId: id, before: existing, after: rows[0] });

  const faConnected = (await db.query('SELECT 1 FROM freeagent_connections WHERE entity_id = $1 LIMIT 1', [existing.entity_id])).rows.length > 0;
  const mirrorRef = 'rent_ledger:' + id;
  const removeMirror = async () => {
    const deleted = (await db.query(
      "DELETE FROM ledger_lines WHERE entity_id = $1 AND source = 'rent_ledger' AND external_ref = $2 RETURNING *",
      [existing.entity_id, mirrorRef],
    )).rows[0];
    if (deleted) await audit(db, { actor, action: 'delete', recordType: 'ledger', recordId: deleted.id, before: deleted });
  };

  let mirroredRow = null;
  if (nextLine) {
    await removeMirror();
    const linked = (await db.query('SELECT * FROM ledger_lines WHERE id = $1', [nextLine])).rows[0];
    if (linked && linked.property_id === null && (await ownerOn(db, existing.property_id, linked.date)) === linked.entity_id) {
      const updated = (await db.query(
        "UPDATE ledger_lines SET property_id = $2, property_by = 'hand', updated_at = now() WHERE id = $1 RETURNING *",
        [linked.id, existing.property_id],
      )).rows[0];
      if (updated) await audit(db, { actor, action: 'update', recordType: 'ledger', recordId: linked.id, before: linked, after: updated });
    }
  } else if (!faConnected) {
    if (byHand && nextStatus !== 'waived' && received > 0 && !nextStatement && !nextBank) {
      if ((await ownerOn(db, existing.property_id, existing.due_on)) === existing.entity_id) {
        mirroredRow = (await db.query(
          `INSERT INTO ledger_lines (
             id, entity_id, property_id, date, amount, category, capital_or_revenue, flow,
             source, external_ref, description, property_by
           ) VALUES ($1, $2, $3, $4, $5, 'Rent', 'revenue', 'income', 'rent_ledger', $6, $7, 'hand')
           ON CONFLICT (entity_id, source, external_ref) WHERE external_ref IS NOT NULL
           DO UPDATE SET property_id = EXCLUDED.property_id,
                         date = EXCLUDED.date,
                         amount = EXCLUDED.amount,
                         description = EXCLUDED.description,
                         updated_at = now()
           RETURNING *`,
          [newId(), existing.entity_id, existing.property_id, existing.due_on, received, mirrorRef, 'Rent received · ' + existing.period_month],
        )).rows[0];
        await audit(db, { actor, action: 'upsert', recordType: 'ledger', recordId: mirroredRow.id, after: mirroredRow });
      } else {
        await removeMirror();
      }
    } else {
      await removeMirror();
    }
  } else {
    await removeMirror();
  }

  return { ...rows[0], freeagent_connected: faConnected, mirrored_to_books: Boolean(mirroredRow) };
}

// A read-only comparison for maintenance reports and the final check before approving a chase.
export async function reviewRent(db, options, context) {
  return reconcile(db, { ...options, preview: true }, context);
}

export async function checkChase(db, row) {
  if ((await db.query('SELECT 1 FROM freeagent_connections WHERE entity_id=$1',[row.entity_id])).rows.length)
    throw conflict('Check FreeAgent rent receipts before contacting the tenant. Local rent reminders are disabled for connected accounts.');
  const result = await reviewRent(db, { propertyId: row.property_id, fromMonth: row.period_month, toMonth: row.period_month });
  const current = result.entries.find((e) => e.id === row.id);
  const cfg = await rentSettings(db);
  if (!current || JSON.stringify(current.before) !== JSON.stringify(current.after)
      || !['arrears', 'part_paid'].includes(row.status) || today() <= addDaysIso(row.due_on, Number(cfg.graceDays))) {
    throw badRequest('Check the rent ledger and reconcile again. Rent must still be overdue before sending a chase.');
  }
}

/** Queue an email approval chasing short/unpaid rent or a missing letting agent payout. */
export async function proposeArrearsChase(db, id, { actor = 'owner', access, notify = null, by = {} } = {}) {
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

  await checkChase(db, row);
  if (!row.agent_email) throw badRequest('There is nobody to send this to. Add the letting agent, with an email address, to the tenancy first.');

  const shortfall = round2(Math.max(0, Number(row.expected_amount) - Number(row.received_amount)));
  const recipient = row.agent_name || (row.tenants || []).join(', ') || 'letting agent';
  const subject = `Rent update requested: ${row.property_name} (${row.period_month})`;
  const body = `Hi ${recipient},\n\nCould you please check the rent for ${row.property_name} for ${row.period_month}? Our ledger shows £${Number(row.expected_amount).toFixed(2)} expected and £${Number(row.received_amount).toFixed(2)} recorded (shortfall £${shortfall.toFixed(2)}).\n\nThanks!`;

  const { createApproval } = await import('./approvals.js');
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
      rent_snapshot: [row.expected_amount, row.received_amount, row.status, row.due_on, row.discrepancy_flags],
      property_id: row.property_id,
    },
  }, { actor, notify, ...by });
}
