// Chasers: emails to the letting agent drafted by the app and put in the approval queue. Nothing
// is sent until a person approves; n8n then sends it (docs/AUTOMATIONS.md section 6).
//   - certificates missing or due within `complianceLeadDays`, one email per agent
//   - repairs over the approval limit on posted statements, one email per repair line
// Wording: setting `chaser_templates`; timings: setting `chasers`.
import { createApproval } from './approvals.js';
import { latestSettings } from './settings.js';
import { certificateCounts, certificateWaits, letOnlyKeys } from './certificates.js';
import { today } from './ids.js';

export const fill = (tpl, vars) => String(tpl || '').replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] ?? ''));
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const ukDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const firstName = (name) => String(name || '').split(/\s+/)[0] || 'there';

/** Is there a live or recent chaser with this key? (pending, approved, or done within N days) */
async function alreadyChased(db, key, repeatAfterDays) {
  const { rows } = await db.query(
    `SELECT 1 FROM approvals WHERE dedupe_key = $1 AND (status IN ('pending', 'approved')
       OR (status = 'done' AND executed_at > now() - make_interval(days => $2::int))) LIMIT 1`,
    [key, repeatAfterDays],
  );
  return rows.length > 0;
}

/** Work out the chasers due now. dryRun returns the drafts without queueing them. */
export async function runChasers(db, { on = today(), dryRun = false, actor = 'chasers', notify = null } = {}) {
  const settings = await latestSettings(db, on);
  const cfg = settings.chasers || {};
  const tpl = settings.chaser_templates || {};
  const rules = Object.fromEntries((settings.compliance_rules || []).map((r) => [r.key, r]));
  const lead = Number(cfg.complianceLeadDays ?? 30);
  const repeat = Number(cfg.repeatAfterDays ?? 14);
  const executor = cfg.executor || 'n8n';
  const out = { drafted: [], skipped: [] };

  const queue = async (draft) => {
    if (await alreadyChased(db, draft.dedupe_key, repeat)) { out.skipped.push({ title: draft.title, reason: 'already chased' }); return; }
    if (dryRun) { out.drafted.push(draft); return; }
    out.drafted.push(await createApproval(db, { ...draft, executor, autonomyCategory: 'routineChasers' }, { actor, notify }));
  };

  // ---- Certificates ----
  const items = (await db.query(
    `SELECT c.*, p.name AS property_name, p.letting_agent_id, a.name AS agent_name, a.email AS agent_email
       FROM compliance_items c JOIN properties p ON p.id = c.property_id
       LEFT JOIN contacts a ON a.id = p.letting_agent_id
      WHERE p.status <> 'sold' AND c.status <> 'not_needed' AND ${certificateCounts('c')} AND NOT ${certificateWaits('c', 'p', '$3', '$4')}
        AND NOT EXISTS (SELECT 1 FROM recipe_runs r WHERE NOT r.dry_run
          AND r.status IN ('running','waiting','awaiting_approval','paused')
          AND r.inputs->>'recordType'='compliance' AND r.inputs->>'recordId'=c.id)
        AND NOT (c.status = 'requested' AND c.updated_at > now() - make_interval(days => $2::int))
        AND (c.status = 'missing' OR (c.next_due IS NOT NULL AND c.next_due <= $1))
      ORDER BY p.name, c.next_due`,
    [addDays(on, lead), repeat, on, letOnlyKeys(settings.compliance_rules)],
  )).rows;
  const byAgent = new Map();
  for (const i of items) {
    if (!i.letting_agent_id || !i.agent_email) {
      out.skipped.push({ title: `${rules[i.rule_key]?.label || i.rule_key} at ${i.property_name}`, reason: 'no letting agent with an email on the property' });
      continue;
    }
    if (!byAgent.has(i.letting_agent_id)) byAgent.set(i.letting_agent_id, []);
    byAgent.get(i.letting_agent_id).push(i);
  }
  for (const [agentId, list] of byAgent) {
    const a = list[0];
    const lines = list.map((i) => {
      const label = rules[i.rule_key]?.label || i.rule_key.replace(/_/g, ' ');
      const when = i.status === 'missing' || !i.next_due ? 'not on file' : i.next_due < on ? `overdue since ${ukDate(i.next_due)}` : `due by ${ukDate(i.next_due)}`;
      return `- ${i.property_name}: ${label} (${when})`;
    });
    const properties = [...new Set(list.map((i) => i.property_name))].join(', ');
    const vars = { agent: firstName(a.agent_name), items: lines.join('\n'), properties, signoff: tpl.signoff || '' };
    await queue({
      kind: 'email',
      title: `Ask ${a.agent_name} for ${list.length} certificate${list.length === 1 ? '' : 's'}`,
      summary: lines.join('\n'),
      payload: { to: a.agent_email, subject: fill(tpl.complianceSubject, vars), body: fill(tpl.complianceBody, vars), onDone: { complianceRequested: list.map((i) => i.id) } },
      record_type: 'contact', record_id: agentId,
      dedupe_key: `compliance:${agentId}:${list.map((i) => i.id).sort().join(',')}`,
    });
  }

  // ---- Repairs over the limit on posted statements ----
  const since = addDays(on, -Number(cfg.repairLookbackDays ?? 60));
  const repairs = (await db.query(
    `SELECT l.*, s.period_start, s.period_end, s.agent_contact_id, p.name AS property_name, a.name AS agent_name, a.email AS agent_email
       FROM statement_lines l JOIN statements s ON s.id = l.statement_id
       LEFT JOIN properties p ON p.id = l.property_id
       LEFT JOIN contacts a ON a.id = COALESCE(s.agent_contact_id, p.letting_agent_id)
      WHERE s.status = 'posted' AND NOT l.skip AND l.category = 'Repairs' AND COALESCE(s.period_end, s.received_on) >= $1`,
    [since],
  )).rows;
  // Anything the watchdog list has asked about, or you have closed there, isn't chased twice.
  const handled = new Set((await db.query("SELECT key FROM agent_findings WHERE kind = 'repair_limit' AND (approval_id IS NOT NULL OR status IN ('dismissed', 'sorted'))")).rows.map((f) => f.key));
  for (const r of repairs) {
    if (handled.has(`repair:${r.id}`)) continue;
    const limit = Number((await latestSettings(db, r.period_end || on)).approval_limits?.repairGbp) || 0;
    if (!limit || Math.abs(Number(r.amount)) <= limit) continue;
    if (!r.agent_email) { out.skipped.push({ title: `Repair "${r.description}"`, reason: 'no letting agent email' }); continue; }
    const amount = `£${Math.abs(Number(r.amount)).toFixed(2)}`;
    const period = r.period_end ? new Date(`${r.period_end}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'latest';
    const vars = { agent: firstName(r.agent_name), property: r.property_name || 'the property', description: r.description, amount, limit: `£${limit}`, period, signoff: tpl.signoff || '' };
    await queue({
      kind: 'email',
      title: `Query ${amount} repair at ${r.property_name || 'a property'}`,
      summary: `"${r.description}" on the ${period} statement is over your £${limit} limit.`,
      payload: { to: r.agent_email, subject: fill(tpl.repairSubject, vars), body: fill(tpl.repairBody, vars) },
      record_type: 'property', record_id: r.property_id,
      dedupe_key: `repair:${r.id}`,
    });
  }
  return { ...out, count: out.drafted.length };
}

/** After n8n reports a chaser sent: mark the certificates as requested from the agent. */
export async function afterDone(db, approval) {
  const ids = approval?.payload?.onDone?.complianceRequested;
  if (Array.isArray(ids) && ids.length) {
    await db.query("UPDATE compliance_items SET status = 'requested', updated_at = now() WHERE id = ANY($1) AND status <> 'not_needed'", [ids]);
  }
}
