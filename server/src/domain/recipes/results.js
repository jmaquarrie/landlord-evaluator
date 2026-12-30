import { round2 } from '../../../../src/lib/finance/payments.js';
// Waiting for a result in your own records rather than a reply: a new certificate on file, or the rent
// in your books. Fixed rules decide, never AI, and a wait always has a deadline.
import { activityType } from '../../../../src/lib/activityTypes.js';
import { booksWhere } from '../ledgerPolicy.js';
import { liveOn, monthlyRent } from '../tenancies.js';

/** Rent in the books for a property from a day on. FreeAgent's lines count for owners connected to it. */
export async function rentSince(db, propertyId, since) {
  const { rows } = await db.query(
    `SELECT coalesce(sum(l.amount), 0) AS total, max(l.date) AS latest FROM ledger_lines l
      WHERE l.property_id = $1 AND l.date >= $2 AND l.amount > 0 AND l.capital_or_revenue IS DISTINCT FROM 'capital'
        AND l.category ~* '\\mrent' AND (l.flow IS NULL OR l.flow = 'income') AND ${booksWhere('l')}`, [propertyId, since]);
  return { total: round2(Number(rows[0].total)), latest: rows[0].latest };
}

const latestCertificate = async (db, propertyId, ruleKey) => (await db.query(
  `SELECT id, rule_key, next_due, coalesce(greatest(next_due, last_done), '0001-01-01'::date)::text AS runs_to FROM compliance_items
    WHERE property_id = $1 AND ($2::text IS NULL OR rule_key = $2) AND status NOT IN ('missing', 'not_needed')
    ORDER BY runs_to DESC, created_at DESC LIMIT 1`, [propertyId, ruleKey])).rows[0] || null;

/** What to look for, noted as the wait begins so an old certificate is never taken for the new one. */
export async function resultWanted(db, run, kind, cfg, now) {
  if (!run.property_id) return null;
  if (kind === 'result.certificate') {
    let ruleKey = String(cfg.ruleKey || '').trim() || null;
    if (!ruleKey && activityType(run.record_type) === 'compliance') ruleKey = (await db.query('SELECT rule_key FROM compliance_items WHERE id = $1', [run.record_id])).rows[0]?.rule_key || null;
    if (!ruleKey && run.inputs?.ruleKey) ruleKey = String(run.inputs.ruleKey);
    return { propertyId: run.property_id, ruleKey, after: (await latestCertificate(db, run.property_id, ruleKey))?.runs_to || '0001-01-01' };
  }
  const tenancies = (await db.query('SELECT * FROM tenancies WHERE property_id = $1', [run.property_id])).rows;
  const today = now.toISOString().slice(0, 10);
  // Rent paid by the week comes to less in some months than the average one.
  const amount = round2(liveOn(tenancies, today).reduce((sum, t) => sum + (monthlyRent(t) || 0) * (['weekly', 'four_weekly'].includes(t.rent_frequency) ? 0.85 : 1), 0));
  // The month the recipe began in: rent that arrives a day before this step still counts.
  return { propertyId: run.property_id, since: `${new Date(run.started_at).toISOString().slice(0, 7)}-01`, amount };
}

/** The result, or null while it is still to come. */
export async function resultFound(db, kind, want) {
  if (!want?.propertyId) return null;
  if (kind === 'result.certificate') {
    const c = await latestCertificate(db, want.propertyId, want.ruleKey);
    return c && c.runs_to > want.after ? { certificateId: c.id, ruleKey: c.rule_key, expires: c.next_due } : null;
  }
  const { total, latest } = await rentSince(db, want.propertyId, want.since);
  // Part of the rent is not the rent. A pound either way is rounding.
  return total > 0 && total >= want.amount - 1 ? { amount: total, on: latest } : null;
}
