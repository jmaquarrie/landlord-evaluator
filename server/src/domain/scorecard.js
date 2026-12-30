import { round2 } from '../../../src/lib/finance/payments.js';
// Letting agent scorecard over the last N months, from posted statements, tenancies and the
// compliance register: rent collected vs expected, fees, repairs, certificates, statement timing.
import { agencies, agencyTerms } from './agencies.js';
import { latestSettings } from './settings.js';
import { liveOn, monthlyRent } from './tenancies.js';
import { certificateCounts, certificateWaits, letOnlyKeys } from './certificates.js';
import { today } from './ids.js';

const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const addMonths = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};

export async function agentScorecard(db, { on = today(), months = 12 } = {}) {
  const from = addMonths(on, -months);
  const settings = await latestSettings(db, on);
  const limit = Number(settings.approval_limits?.repairGbp) || 0;
  const usualFee = Number(settings.letting_agent_fee?.percentOfRent) || null;
  // One score for each agency, whoever there is named on the property or statement (F-430).
  const agency = await agencies(db);
  const { lead } = agency;
  const terms = agencyTerms((await db.query('SELECT contact_id, fee_percent FROM agent_terms WHERE fee_percent IS NOT NULL')).rows, agency);
  const props = (await db.query("SELECT id, name, letting_agent_id FROM properties WHERE status <> 'sold'")).rows.map((p) => ({ ...p, letting_agent_id: lead(p.letting_agent_id) }));
  const statements = (await db.query(
    "SELECT * FROM statements WHERE status = 'posted' AND COALESCE(period_end, received_on) BETWEEN $1 AND $2", [from, on],
  )).rows.map((s) => ({ ...s, agent_contact_id: lead(s.agent_contact_id) }));
  const agentIds = [...new Set([...props.map((p) => p.letting_agent_id), ...statements.map((s) => s.agent_contact_id)].filter(Boolean))];
  if (!agentIds.length) return { from, to: on, months, agents: [] };
  const lines = statements.length ? (await db.query('SELECT * FROM statement_lines WHERE statement_id = ANY($1) AND NOT skip', [statements.map((s) => s.id)])).rows : [];
  const tenancies = (await db.query('SELECT * FROM tenancies')).rows;
  const compliance = (await db.query(`SELECT c.* FROM compliance_items c JOIN properties p ON p.id = c.property_id WHERE c.status <> 'not_needed' AND ${certificateCounts('c')} AND NOT ${certificateWaits('c', 'p', '$1', '$2')}`, [on, letOnlyKeys(settings.compliance_rules)])).rows;
  const done = (await db.query("SELECT record_id, count(*)::int AS n FROM approvals WHERE status = 'done' AND record_type = 'contact' AND executed_at >= $1 GROUP BY record_id", [from])).rows;

  const agents = agentIds.map((id) => {
    const agreedFee = terms.has(id) ? Number(terms.get(id)) : usualFee;
    const managed = props.filter((p) => p.letting_agent_id === id);
    const mine = statements.filter((s) => s.agent_contact_id === id || (!s.agent_contact_id && lines.some((l) => l.statement_id === s.id && managed.some((p) => p.id === l.property_id))));
    const myLines = lines.filter((l) => mine.some((s) => s.id === l.statement_id));
    const sum = (cat) => round2(myLines.filter((l) => l.category === cat).reduce((t, l) => t + Number(l.amount), 0));
    const rent = sum('Rent');
    const fees = -sum('Letting agent fees');
    const repairsLines = myLines.filter((l) => l.category === 'Repairs');
    const repairs = -round2(repairsLines.reduce((t, l) => t + Number(l.amount), 0));
    const overLimit = limit ? repairsLines.filter((l) => Math.abs(Number(l.amount)) > limit).length : 0;

    // Rent expected for each monthly statement, from the tenancies live at its end date.
    let expected = 0;
    let missingMonths = 0;
    for (const s of mine) {
      if (!s.period_start || !s.period_end) continue;
      const span = days(s.period_start, s.period_end);
      if (span < 25 || span > 35) continue;
      for (const p of managed) {
        const exp = liveOn(tenancies.filter((t) => t.property_id === p.id), s.period_end).reduce((t, x) => t + (monthlyRent(x) || 0), 0);
        if (!exp) continue;
        expected += exp;
        const got = myLines.filter((l) => l.statement_id === s.id && l.property_id === p.id && l.category === 'Rent').reduce((t, l) => t + Number(l.amount), 0);
        if (got <= 0) missingMonths++;
      }
    }
    const lateness = mine.filter((s) => s.period_end).map((s) => days(s.period_end, s.received_on));
    const avgDaysToStatement = lateness.length ? Math.round(lateness.reduce((a, b) => a + b, 0) / lateness.length) : null;
    const certs = compliance.filter((c) => managed.some((p) => p.id === c.property_id));
    const overdue = certs.filter((c) => c.next_due && c.next_due < on).length;
    const missing = certs.filter((c) => c.status === 'missing').length;
    const collection = expected ? Math.min(100, Math.round((rent / expected) * 1000) / 10) : null;
    const feePercent = rent ? Math.round((fees / rent) * 1000) / 10 : null;

    let score = 100;
    const reasons = [];
    if (collection !== null && collection < 100) { const d = Math.round((100 - collection) * 2); score -= d; reasons.push(`${collection}% of expected rent collected (−${d})`); }
    if (missingMonths) { score -= missingMonths * 3; reasons.push(`${missingMonths} property-month${missingMonths === 1 ? '' : 's'} with no rent (−${missingMonths * 3})`); }
    if (overdue + missing) { score -= (overdue + missing) * 5; reasons.push(`${overdue} certificate${overdue === 1 ? '' : 's'} overdue, ${missing} missing (−${(overdue + missing) * 5})`); }
    if (overLimit) { score -= overLimit * 4; reasons.push(`${overLimit} repair${overLimit === 1 ? '' : 's'} over your limit (−${overLimit * 4})`); }
    if (avgDaysToStatement !== null && avgDaysToStatement > 7) { const d = Math.min(15, avgDaysToStatement - 7); score -= d; reasons.push(`statements arrive ${avgDaysToStatement} days after the period (−${d})`); }
    if (agreedFee && feePercent !== null && feePercent > agreedFee * 1.25 + 0.5) { score -= 5; reasons.push(`fees ${feePercent}% of rent vs ${agreedFee}% agreed (−5)`); }
    if (!mine.length) reasons.push('No posted statements in this period');

    const g = agency.of(id);
    const members = g?.members.map((c) => c.id) || [id];
    return {
      contact_id: id, name: g?.name || 'Unknown agent', contacts: members.length,
      properties: managed.map((p) => p.name), statements: mine.length,
      rentCollected: rent, rentExpected: round2(expected), collectionPercent: collection, missingMonths,
      fees: round2(fees), feePercent, agreedFeePercent: agreedFee,
      repairs, repairCount: repairsLines.length, overLimitRepairs: overLimit,
      repairsPerPropertyYear: managed.length ? round2((repairs / managed.length) * (12 / months)) : null,
      certificatesOverdue: overdue, certificatesMissing: missing,
      avgDaysToStatement, lastStatement: mine.map((s) => s.received_on).sort().at(-1) || null,
      chasersSent: done.filter((d) => members.includes(d.record_id)).reduce((t, d) => t + d.n, 0),
      score: Math.max(0, Math.min(100, score)), reasons,
    };
  });
  return { from, to: on, months, agents: agents.sort((a, b) => a.score - b.score) };
}
