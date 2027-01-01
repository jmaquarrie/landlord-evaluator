// What needs attention, worked out once. Today, the bell and the weekly review all read from here,
// so a certificate, task or renewal can't be "due" on one screen and missing from another.
//
// Each due item says whether it is only coming up or needs attention now (`alert`). How far ahead
// each looks is the `attention_windows` setting, plus tenancy_alerts and company_alerts.
import { calendarDay } from '../../../src/lib/calendar.js';
import { licenceCost, licencePrice } from '../../../src/lib/areaRules.js';
import { KINDS } from '../../../src/lib/captures.js';
import { certificateCounts, certificateWaits, letOnlyKeys } from './certificates.js';
import { backupProblem } from './serverWatch.js';
import { fixedTermsApply } from '../../../src/lib/rentalLaw.js';
import { agentAttention } from './agentWatch.js';
import { rentalAttention } from './rentalLaw.js';
import { outbox } from './outbox.js';
import { reconciliation } from './freeagent.js';
import { followUps } from './prospecting.js';
import { latestSettings } from './settings.js';
import { getsAlert } from '../../../src/lib/areas.js';
import { can } from './areaRules.js';

const DEFAULTS = {
  complianceDays: 60, complianceAlertDays: 30, taskDays: 14, loanDays: 180, loanAlertDays: 90,
  insuranceDays: 45, insuranceAlertDays: 30, tenancyAlertDays: 30, followUpDays: 3, emptyVisitDays: 14, backupDays: 2,
};
const VISIT_NOTICE_DAYS = 7; // a visit to an empty property shows this long before it is due
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const ukDate = (iso) => iso.split('-').reverse().join('/');
const days = (value, fallback) => (Number.isFinite(Number(value ?? NaN)) ? Number(value) : fallback);

export function attentionWindows(settings = {}) {
  const w = settings.attention_windows || {};
  return {
    ...Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, days(w[k], v)])),
    fixedTermDays: days(settings.tenancy_alerts?.fixedTermEndingDays, 60),
    depositProtectDays: days(settings.tenancy_alerts?.depositProtectDays, 30),
    accountsDays: days(settings.company_alerts?.accountsDays, 60),
    confirmationDays: days(settings.company_alerts?.confirmationDays, 30),
  };
}

/** The entities a request covers: null means all of them (an owner with nothing picked). */
export function attentionScope(access, entityId = null) {
  const picked = entityId ? [String(entityId)] : null;
  if (!access || access.isOwner) return picked;
  return picked ? picked.filter((id) => access.read?.has(id)) : [...(access.read || [])];
}

/** "Kitchen refit | 12 Sample Street", or just the project when it has no property or already names it (F-423). */
const withProperty = (project, property) => (property && !String(project || '').includes(property) ? `${project} | ${property}` : project);

/** What to do about a licence. When the council's scheme ends with it, there may be nothing to renew. */
function licenceDetail(c, { area, next, payOn }) {
  if (c.status === 'missing') return payOn ? `Licence needed: ${licencePrice(area, c.cost)}` : 'The council’s scheme has ended: check if there is a new one';
  if (c.status === 'requested') return 'Licence asked for or applied for';
  return payOn ? `Licence runs out${next ? `: £${next.toLocaleString('en-GB')} to renew` : ''}` : 'The council’s scheme ends: check if there will be a new one';
}

/**
 * Every dated thing the owner has to deal with, soonest first.
 * @param {{ access: object, entityId?: string|null, propertyId?: string|null, now?: Date|number, settings?: object }} opts
 */
export async function dueItems(db, { access, entityId = null, propertyId = null, now = new Date(), settings = null }) {
  const cfg = settings || await latestSettings(db);
  const w = attentionWindows(cfg);
  const on = calendarDay(now);
  const ids = attentionScope(access, entityId);
  const owner = !access || Boolean(access.isOwner);
  if (ids && !ids.length) return [];

  const within = (due, n) => Boolean(due) && due <= addDays(on, n);
  const tone = (due, soon) => (!due ? 'neutral' : due < on ? 'danger' : within(due, soon) ? 'warning' : 'neutral');
  /** Rows of one table, limited to the entities (and property) asked for. */
  const rows = async (sql, { entity, property = null }, params = []) => {
    const values = [...params];
    const where = [];
    if (ids) where.push(`${entity} = ANY($${values.push(ids)})`);
    if (propertyId) where.push(property ? `${property} = $${values.push(propertyId)}` : 'false');
    return (await db.query(`${sql}${where.map((c) => ` AND ${c}`).join('')}`, values)).rows;
  };
  const unsold = "(p.id IS NULL OR p.status <> 'sold')";

  const [compliance, tasks, loans, insurance, entities, tenancies, repairs, contacts, payments, scans, legal, agents, empty, outgoing, backup] = await Promise.all([
    rows(`SELECT c.id, c.property_id, c.rule_key, c.next_due, c.status, c.last_done, c.cost, c.area_id, c.created_at, c.updated_at, p.name AS property_name, p.entity_id,
                 ${certificateWaits('c', 'p', '$2', '$3')} AS waits
            FROM compliance_items c JOIN properties p ON p.id = c.property_id
           WHERE p.status <> 'sold' AND c.status <> 'not_needed' AND (c.status = 'missing' OR c.next_due <= $1) AND ${certificateCounts('c')}`,
      { entity: 'p.entity_id', property: 'c.property_id' }, [addDays(on, w.complianceDays), on, letOnlyKeys(cfg.compliance_rules)]),
    rows(`SELECT t.id, t.project_id, t.name, t.due_on, t.priority, t.created_at, t.updated_at, j.name AS project_name, j.entity_id, j.property_id, p.name AS property_name
            FROM tasks t JOIN projects j ON j.id = t.project_id LEFT JOIN properties p ON p.id = j.property_id
           WHERE j.deleted_at IS NULL AND t.done_at IS NULL AND t.due_on <= $1`,
      { entity: 'j.entity_id', property: 'j.property_id' }, [addDays(on, w.taskDays)]),
    rows(`SELECT l.id, l.entity_id, l.property_id, l.lender, l.fixed_until, l.term_end, l.created_at, l.updated_at, p.name AS property_name
            FROM loans l LEFT JOIN properties p ON p.id = l.property_id
           WHERE ${unsold} AND (l.fixed_until <= $1 OR l.term_end <= $1)`,
      { entity: 'l.entity_id', property: 'l.property_id' }, [addDays(on, w.loanDays)]),
    rows(`SELECT i.id, i.entity_id, i.property_id, i.insurer, i.renews_on, i.created_at, i.updated_at, p.name AS property_name
            FROM insurance_policies i LEFT JOIN properties p ON p.id = i.property_id
           WHERE ${unsold} AND i.renews_on <= $1`,
      { entity: 'i.entity_id', property: 'i.property_id' }, [addDays(on, w.insuranceDays)]),
    rows(`SELECT id, name, accounts_due, confirmation_due, created_at, updated_at FROM entities
           WHERE archived_at IS NULL AND (accounts_due <= $1 OR confirmation_due <= $2)`,
      { entity: 'id' }, [addDays(on, w.accountsDays), addDays(on, w.confirmationDays)]),
    rows(`SELECT t.id, t.property_id, t.status, t.start_on, t.fixed_term_end, t.deposit, t.deposit_protected_on, t.created_at, t.updated_at,
                 p.name AS property_name, p.nation, p.entity_id
            FROM tenancies t JOIN properties p ON p.id = t.property_id
           WHERE p.status <> 'sold' AND t.status <> 'ended'
             AND ((t.status = 'current' AND t.fixed_term_end <= $1) OR (t.deposit > 0 AND t.deposit_protected_on IS NULL))`,
      { entity: 'p.entity_id', property: 't.property_id' }, [addDays(on, w.fixedTermDays)]),
    rows(`SELECT j.id, j.name, j.entity_id, j.property_id, m.needs, m.created_at, m.updated_at, p.name AS property_name
            FROM maintenance_jobs m JOIN projects j ON j.id = m.project_id JOIN properties p ON p.id = j.property_id
           WHERE m.needs IS NOT NULL AND m.closed_at IS NULL AND NOT m.paused AND j.deleted_at IS NULL`,
      { entity: 'j.entity_id', property: 'j.property_id' }),
    // Contacts are shared by every entity, so they only show with no entity picked.
    entityId || propertyId ? [] : followUps(db, { on, withinDays: w.followUpDays }),
    // Money is matched per entity, so a missing payment can't be pinned on one property.
    owner && !propertyId ? reconciliation(db, { entityId: entityId || undefined }) : [],
    owner ? rows(`SELECT c.id, c.reading, c.created_at, c.updated_at, p.id AS property_id, p.name AS property_name, p.entity_id
            FROM captures c LEFT JOIN properties p ON p.id = c.reading->>'property_id' WHERE c.status = 'review'`,
      { entity: 'p.entity_id', property: 'p.id' }) : [],
    rentalAttention(db, { ids, propertyId, on, settings: cfg }),
    // An agent's list covers every entity, so it only shows with none picked.
    owner && !entityId && !propertyId ? agentAttention(db, { on, settings: cfg }) : [],
    // Owned with nobody living there today. "Let" with no tenancy ever recorded is a gap in the records, not an empty home.
    w.emptyVisitDays > 0 ? rows(`SELECT p.id, p.id AS property_id, p.entity_id, p.name, p.acquired_on, p.created_at, p.updated_at,
                 (SELECT max(v.visited_on) FROM property_visits v WHERE v.property_id = p.id AND v.visited_on <= $1) AS visited_on,
                 (SELECT max(t.ended_on) FROM tenancies t WHERE t.property_id = p.id AND t.ended_on <= $1) AS emptied_on
            FROM properties p
           WHERE p.status <> 'sold' AND (p.acquired_on IS NULL OR p.acquired_on <= $1)
             AND NOT EXISTS (SELECT 1 FROM tenancies t WHERE t.property_id = p.id AND t.status <> 'ended'
                   AND (t.start_on <= $1 OR (t.start_on IS NULL AND t.status <> 'upcoming')) AND (t.ended_on IS NULL OR t.ended_on >= $1))
             AND (p.status <> 'let' OR EXISTS (SELECT 1 FROM tenancies t WHERE t.property_id = p.id))`,
      { entity: 'p.entity_id', property: 'p.id' }, [on]) : [],
    owner && !entityId && !propertyId ? outbox(db, { now: +new Date(now) }) : null,
    owner && !entityId && !propertyId ? backupProblem(db, { days: w.backupDays, now: +new Date(now) }) : null,
  ]);

  const labels = Object.fromEntries((cfg.compliance_rules || []).map((r) => [r.key, r.label]));
  const at = (path, id) => `#/${path}/${encodeURIComponent(id)}`;
  const recordHref = (r, tab) => (r.property_id ? `${at('property', r.property_id)}/${tab}` : `#/finance/${tab}`);
  const items = [];
  const add = (type, recordType, r, fields) => items.push({
    type, record_type: recordType, record_id: r.id, entity_id: r.entity_id ?? null, property_id: r.property_id ?? null,
    created_at: r.created_at ?? null, updated_at: r.updated_at ?? null, ...fields,
  });

  // A deposit with no protection date has its own alert, with the legal deadline.
  const unprotectedAt = new Set(tenancies.filter((t) => Number(t.deposit) > 0 && !t.deposit_protected_on).map((t) => t.property_id));
  for (const c of compliance) {
    if (c.rule_key === 'deposit' && unprotectedAt.has(c.property_id)) continue;
    const missing = c.status === 'missing';
    const licence = c.area_id ? licenceCost(c, cfg.area_rules, on) : null;
    add('compliance', 'compliance', c, {
      key: `compliance:${c.id}`, due_on: c.next_due, status: c.status, rule_key: c.rule_key, ...(licence && { licence: true }),
      title: `${labels[c.rule_key] || String(c.rule_key).replace(/_/g, ' ')} · ${c.property_name}`,
      detail: c.waits ? 'Empty: needed before the next let' : licence ? licenceDetail(c, licence) : missing ? 'Certificate missing' : c.status === 'requested' ? 'Requested from letting agent' : 'Certificate due',
      href: `${at('property', c.property_id)}/compliance`,
      tone: c.waits ? 'neutral' : missing ? 'danger' : tone(c.next_due, w.complianceAlertDays),
      alert: !c.waits && (missing || within(c.next_due, w.complianceAlertDays)),
    });
  }
  for (const t of tasks) {
    add('task_due', 'task', t, {
      key: `task_due:${t.id}`, due_on: t.due_on, title: t.name, detail: withProperty(t.project_name, t.property_name), priority: t.priority,
      project_id: t.project_id, project_name: t.project_name, href: `${at('tasks', t.project_id)}/${encodeURIComponent(t.id)}`,
      tone: tone(t.due_on, 3), alert: within(t.due_on, 0),
    });
  }
  for (const l of loans) {
    const dates = [
      [l.fixed_until, 'Fixed rate ends', 'Review with broker', `renewal_loan:${l.id}`],
      [l.term_end, 'Loan term ends', 'Arrange refinance', `renewal_loan${within(l.fixed_until, w.loanDays) ? '_term' : ''}:${l.id}`],
    ];
    for (const [due, label, advice, key] of dates) {
      if (!within(due, w.loanDays)) continue;
      add('renewal_due', 'loan', l, {
        key, due_on: due, title: `${label} · ${l.lender}`, detail: l.property_name || advice,
        // The pack page compares a new mortgage and gathers what a broker needs. Members can't open it.
        href: owner && l.property_id && l.entity_id ? `#/lender-pack?entity=${encodeURIComponent(l.entity_id)}&property=${encodeURIComponent(l.property_id)}` : recordHref(l, 'loans'),
        tone: tone(due, w.loanAlertDays), alert: within(due, w.loanAlertDays), open: owner && l.property_id ? 'Prepare to refinance' : 'Open loan',
      });
    }
  }
  for (const i of insurance) {
    add('renewal_due', 'insurance', i, {
      key: `renewal_insurance:${i.id}`, due_on: i.renews_on, title: `Insurance renewal · ${i.insurer}`, detail: i.property_name || '',
      href: recordHref(i, 'insurance'), tone: tone(i.renews_on, w.insuranceAlertDays), alert: within(i.renews_on, w.insuranceAlertDays), open: 'Open policy',
    });
  }
  for (const e of entities) {
    const filings = [
      [e.accounts_due, w.accountsDays, 'accounts', 'Company accounts due', 'Companies House / HMRC'],
      [e.confirmation_due, w.confirmationDays, 'conf', 'Confirmation statement due', 'Companies House'],
    ];
    for (const [due, window, kind, label, detail] of filings) {
      if (!within(due, window)) continue;
      add('renewal_due', 'entity', { ...e, entity_id: e.id }, {
        key: `renewal_entity_${kind}:${e.id}`, due_on: due, title: `${label} · ${e.name}`, detail, href: at('entity', e.id),
        tone: tone(due, window), alert: true, open: 'Open entity',
      });
    }
  }
  for (const t of tenancies) {
    const unprotected = Number(t.deposit) > 0 && !t.deposit_protected_on;
    const href = `${at('property', t.property_id)}/tenancy`;
    if (unprotected) {
      // A legal deadline: worth showing before it passes, not only after.
      const due = t.start_on ? addDays(t.start_on, w.depositProtectDays) : null;
      add('renewal_due', 'tenancy', t, {
        key: `renewal_tenancy:${t.id}`, due_on: due, title: `Unprotected deposit · ${t.property_name}`,
        detail: 'Ask the agent for the deposit certificate', href, tone: !due || due < on ? 'danger' : 'warning', alert: true, open: 'Open tenancy', deposit: true,
      });
    }
    if (t.status === 'current' && fixedTermsApply(t.nation, on) && within(t.fixed_term_end, w.fixedTermDays)) {
      add('renewal_due', 'tenancy', t, {
        key: `renewal_tenancy${unprotected ? '_term' : ''}:${t.id}`, due_on: t.fixed_term_end,
        title: `${t.fixed_term_end < on ? 'Fixed term ended' : 'Fixed term ending'} · ${t.property_name}`,
        detail: 'Renew, go periodic or review the rent', href,
        tone: tone(t.fixed_term_end, w.tenancyAlertDays), alert: within(t.fixed_term_end, w.tenancyAlertDays), open: 'Open tenancy',
      });
    }
  }
  for (const p of empty) {
    // Count from the last visit, or from the day it became empty if that is later.
    const from = [p.visited_on, p.emptied_on, p.visited_on || p.emptied_on ? null : p.acquired_on].filter(Boolean).sort().at(-1) || calendarDay(p.created_at);
    const next = addDays(from, w.emptyVisitDays);
    // With no visit on record there is nothing to be late for, so the first one is simply due today.
    const due = !p.visited_on && next < on ? on : next;
    if (!within(due, VISIT_NOTICE_DAYS)) continue;
    add('empty_visit', 'property', p, {
      key: `empty_visit:${p.id}:${from}`, due_on: due, title: `Visit empty property · ${p.name}`,
      detail: p.visited_on ? `Check its condition. Last visit ${ukDate(p.visited_on)}` : 'Check its condition. No visit recorded yet',
      href: `${at('property', p.id)}/tenancy`, tone: tone(due, 0), alert: within(due, 0), open: 'Record visit',
    });
  }
  for (const f of contacts) {
    add('follow_up', 'contact', { id: f.contact_id }, {
      key: `follow_up:${f.contact_id}`, due_on: f.due, title: `Follow up · ${f.name}`, detail: [f.kind, f.company].filter(Boolean).join(' · '),
      href: at('contact', f.contact_id), tone: f.due < on ? 'warning' : 'neutral', alert: f.due <= on,
    });
  }
  for (const r of repairs) {
    add('maintenance', 'project', r, {
      key: `maintenance:${r.id}`, due_on: null, title: r.needs, detail: `${r.name} · ${r.property_name}`,
      href: at('project', r.id), tone: 'warning', alert: true, open: 'Open job',
    });
  }
  for (const { id, record_type: recordType, soon, tab, ...l } of legal) {
    add('rental_rule', recordType, { id, ...l }, {
      ...l, href: `#/rental-rules/${tab}`, tone: l.due_on ? tone(l.due_on, soon) : 'warning', alert: !l.due_on || within(l.due_on, soon), open: 'Open rules',
    });
  }
  for (const a of agents) {
    add('agent_watch', 'contact', a, {
      key: `agent_watch:${a.id}`, due_on: null, title: a.title, detail: a.detail, href: '#/finance/agents', tone: a.silent ? 'danger' : 'warning', alert: true, open: 'Open questions',
    });
  }
  for (const m of (outgoing?.waiting || []).filter((x) => x.late)) {
    add('email_unsent', 'approvals', m, {
      key: `email_unsent:${m.id}`, due_on: null, title: `Email not sent · ${m.to.join(', ')}`, detail: m.why,
      href: '#/settings/email', tone: 'danger', alert: true, open: 'Fix sending',
    });
  }
  if (backup) {
    add('backup_late', 'server', { id: 'backup' }, {
      key: `backup_late:${backup.title ? 'plain' : backup.at ? new Date(backup.at).toISOString().slice(0, 10) : 'never'}`, due_on: null, title: backup.title || (backup.at ? 'Backup is late' : 'Set up backups'), detail: backup.detail,
      href: '#/settings/server', tone: 'danger', alert: true, open: 'Open server settings',
    });
  }
  for (const s of scans) {
    add('scan', 'capture', s, {
      key: `scan:${s.id}`, due_on: null, title: `Check scan · ${labels[s.reading?.rule_key] || KINDS[s.reading?.kind]?.label || 'File'}`,
      detail: s.property_name || 'Choose the property', href: at('scan', s.id), tone: 'warning', alert: true, open: 'Check it',
    });
  }
  for (const p of payments.filter((r) => r.status === 'missing')) {
    const due = p.period_end || p.received_on;
    add('payment_missing', 'statement', { id: p.statement_id, entity_id: p.entity_id }, {
      key: `payment_missing:${p.statement_id}:${p.entity_id}`, due_on: due, title: `Check agent payout · ${p.entity_name}`,
      detail: `£${Number(p.amount).toFixed(2)} on the statement. No bank link confirmed. Check the payout in FreeAgent.`, href: at('statement',p.statement_id), tone: 'danger', alert: true, amount: Math.abs(Number(p.amount)) || 0,
    });
  }
  const theirs = access?.manager ? items.filter((i) => getsAlert((area) => can(access, area), i.type, i.record_type)) : items;
  return theirs.sort((a, b) => (a.due_on || '').localeCompare(b.due_on || '') || a.title.localeCompare(b.title));
}

/** SQL limiting `alias`.property_id to a scope. With a scope, unlinked rows are left out. */
function propertyScope(alias, { ids, propertyId }, params) {
  if (propertyId) return ` AND ${alias}.property_id = $${params.push(propertyId)}`;
  return ids ? ` AND ${alias}.property_id IN (SELECT id FROM properties WHERE entity_id = ANY($${params.push(ids)}))` : '';
}

/** Open incoming emails flagged for attention or whose reminder has arrived (owner only). */
export async function attentionEmails(db, { ids = null, propertyId = null, limit = 60 } = {}) {
  const params = [];
  const scope = propertyScope('e', { ids, propertyId }, params);
  return (await db.query(
    `SELECT e.id, e.subject, e.from_address, e.from_name, e.received_at, e.created_at, e.needs_attention, e.attention_level,
            e.attention_reason, e.remind_at, e.summary, e.property_id, e.contact_id, p.name AS property_name, p.entity_id AS property_entity_id
       FROM emails e LEFT JOIN properties p ON p.id = e.property_id
      WHERE e.direction = 'in' AND NOT e.resolved AND e.status NOT IN ('done', 'ignored')
        AND (e.needs_attention OR e.remind_at IS NOT NULL) AND (e.remind_at IS NULL OR e.remind_at <= now())${scope}
      ORDER BY coalesce(e.remind_at, e.received_at) DESC LIMIT ${Math.min(500, limit)}`, params)).rows;
}

/** Recipe runs waiting for a decision or flagged by the AI review (owner only). */
export async function attentionRuns(db, { ids = null, propertyId = null, limit = 30 } = {}) {
  const params = [];
  const scope = propertyScope('rr', { ids, propertyId }, params);
  return (await db.query(
    `SELECT rr.id, rr.status, rr.ai_review, rr.property_id, rr.started_at, rr.updated_at, r.name AS recipe_name,
            p.name AS property_name, p.entity_id AS property_entity_id
       FROM recipe_runs rr LEFT JOIN recipes r ON r.id = rr.recipe_id LEFT JOIN properties p ON p.id = rr.property_id
      WHERE rr.status NOT IN ('cancelled', 'expired') AND rr.parent_run_id IS NULL
        AND (rr.status = 'awaiting_approval' OR rr.ai_review->>'important' = 'true'
          OR EXISTS (SELECT 1 FROM recipe_runs b WHERE b.parent_run_id = rr.id AND b.status NOT IN ('cancelled', 'expired')
            AND (b.status = 'awaiting_approval' OR b.ai_review->>'important' = 'true')))${scope}
      ORDER BY rr.updated_at DESC LIMIT ${limit}`, params)).rows;
}
