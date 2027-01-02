import { longUkDate as ukDate } from '../../../src/lib/ukDate.js';
import { round2 } from '../../../src/lib/finance/payments.js';
// The letting agent watchdog: compares posted statements, tenancies and repairs with what was agreed,
// and keeps a list of questions for each agent. Fixed rules only, and nothing is sent without approval.
import { rentIncrease } from '../../../src/lib/rentalLaw.js';
import { calendarDay } from '../../../src/lib/calendar.js';
import { postcodeSector } from '../../../src/lib/evidence.js';
import { agencies, agencyTerms } from './agencies.js';
import { createApproval, notifyApproval } from './approvals.js';
import { audit } from './audit.js';
import { fill, firstName } from './chasers.js';
import { badRequest, notFound } from './errors.js';
import { newId } from './ids.js';
import { gbp, jobStatus } from './maintenance.js';
import { latestSettings } from './settings.js';
import { monthlyRent } from './tenancies.js';

const DAY = 86400000;
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d, n) => new Date(ms(d) + n * DAY).toISOString().slice(0, 10);
const between = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
const sum = (list, f) => round2(list.reduce((t, x) => t + f(x), 0));
const monthName = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The rent on a day, stepping back through increases recorded since. `increases` are done ones, any order. */
export function rentOn(tenancy, day, increases = []) {
  const later = increases.filter((i) => i.starts_on > day).sort((a, b) => (a.starts_on < b.starts_on ? -1 : 1))[0];
  return monthlyRent(later ? { ...tenancy, rent: later.from } : tenancy) || 0;
}

/** Rent due in a statement period, by the day, so a tenancy starting mid-month is not called short. */
function rentDue(tenancies, period, increases) {
  let due = 0;
  for (const t of tenancies) {
    if (t.status === 'upcoming' || (t.status === 'ended' && !t.ended_on)) continue;
    const from = t.start_on && t.start_on > period.start ? t.start_on : period.start;
    const to = t.ended_on && t.ended_on < period.end ? t.ended_on : period.end;
    if (to < from) continue;
    due += (rentOn(t, period.end, increases.get(t.id)) * (between(from, to) + 1)) / (between(period.start, period.end) + 1);
  }
  return round2(due);
}

/** The middle asking rent for homes of the same size nearby, once there are enough real adverts. */
export async function localRent(db, p, { on, settings }) {
  const need = Number(settings.listing_intake?.minRentComps) || 3;
  const sector = postcodeSector(p.postcode || '');
  if (!sector || p.beds === null || p.beds === undefined) return { count: 0, need, sector: sector || null, beds: p.beds ?? null, middle: null };
  const since = addDays(on, -Math.round((Number(settings.listing_intake?.rentCompMonths) || 12) * 30.44));
  // Area averages saved by the rent lookup are not homes.
  const rents = (await db.query("SELECT rent_monthly FROM rent_comparables WHERE sector = $1 AND beds = $2 AND seen_on >= $3 AND COALESCE(listing_key, '') NOT LIKE 'ons-voa:%' ORDER BY rent_monthly", [sector, p.beds, since])).rows.map((r) => Number(r.rent_monthly));
  const half = Math.floor(rents.length / 2);
  return { count: rents.length, need, sector, beds: p.beds, middle: rents.length < need ? null : rents.length % 2 ? rents[half] : (rents[half - 1] + rents[half]) / 2 };
}

/** Work out every question there is to ask, from the records alone. */
export async function findQuestions(db, { on = calendarDay(new Date()) } = {}) {
  const settings = await latestSettings(db, on);
  const cfg = settings.agent_watch || {};
  const tolerance = Number(cfg.toleranceGbp ?? 1);
  const from = addDays(on, -365);
  const fresh = addDays(on, -Number(cfg.newWithinDays ?? 120));
  // Everyone at one agency counts as its lead contact, so nothing is judged person by person.
  const agency = await agencies(db);
  const { lead } = agency;
  const props = (await db.query("SELECT id, name, postcode, nation, beds, letting_agent_id FROM properties WHERE status <> 'sold'")).rows.map((p) => ({ ...p, letting_agent_id: lead(p.letting_agent_id) }));
  const prop = new Map(props.map((p) => [p.id, p]));
  const statements = (await db.query("SELECT * FROM statements WHERE status <> 'rejected' AND COALESCE(period_end, received_on) BETWEEN $1 AND $2 ORDER BY COALESCE(period_end, received_on)", [from, on])).rows.map((s) => ({ ...s, agent_contact_id: lead(s.agent_contact_id) }));
  const lines = statements.length ? (await db.query('SELECT * FROM statement_lines WHERE statement_id = ANY($1) AND NOT skip ORDER BY position, id', [statements.map((s) => s.id)])).rows : [];
  const tenancies = (await db.query('SELECT * FROM tenancies')).rows.map((t) => ({ ...t, agent_contact_id: lead(t.agent_contact_id) }));
  const increases = new Map();
  for (const r of (await db.query("SELECT tenancy_id, data FROM tenancy_requests WHERE kind = 'rent' AND status = 'done'")).rows) increases.set(r.tenancy_id, [...(increases.get(r.tenancy_id) || []), r.data]);
  const terms = agencyTerms((await db.query('SELECT contact_id, fee_percent FROM agent_terms')).rows, agency);
  const agreedPrices = (await db.query("SELECT p.property_id, m.state->'accepted' AS accepted FROM maintenance_jobs m JOIN projects p ON p.id = m.project_id WHERE m.state ? 'accepted'")).rows;

  const out = [];
  const add = (f) => out.push({ property_id: null, amount: null, href: null, fresh: true, ...f });
  const agentOf = (s) => s.agent_contact_id || prop.get(lines.find((l) => l.statement_id === s.id && prop.get(l.property_id)?.letting_agent_id)?.property_id)?.letting_agent_id || null;
  const byAgent = new Map();
  for (const s of statements) {
    const a = agentOf(s);
    if (a) byAgent.set(a, [...(byAgent.get(a) || []), s]);
  }

  for (const [agent, all] of byAgent) {
    const posted = all.filter((s) => s.status === 'posted');
    // One month's statements together: some agents send one for each property.
    const months = new Map();
    for (const s of all.filter((x) => x.period_start && x.period_end)) {
      const span = between(s.period_start, s.period_end);
      if (span < 25 || span > 35) continue;
      const k = s.period_end.slice(0, 7);
      const m = months.get(k) || { start: s.period_start, end: s.period_end, ids: [], draft: false };
      m.start = m.start < s.period_start ? m.start : s.period_start;
      m.end = m.end > s.period_end ? m.end : s.period_end;
      m.ids.push(s.id);
      m.draft ||= s.status !== 'posted';
      months.set(k, m);
    }
    const periods = [...months.values()].sort((a, b) => (a.end < b.end ? -1 : 1));
    // A month still being checked isn't judged, nor any after it: the figures aren't settled.
    const settled = periods.slice(0, periods.findIndex((m) => m.draft) < 0 ? undefined : periods.findIndex((m) => m.draft));
    const mine = lines.filter((l) => posted.some((s) => s.id === l.statement_id));
    const day = new Map(posted.map((s) => [s.id, s.period_end || s.received_on]));
    const managed = props.filter((p) => p.letting_agent_id === agent || tenancies.some((t) => t.property_id === p.id && t.agent_contact_id === agent));

    // ---- Rent short, added up so a late payment that arrives later cancels out ----
    for (const p of managed) {
      const homes = tenancies.filter((t) => t.property_id === p.id);
      const seen = settled.findIndex((m) => mine.some((l) => m.ids.includes(l.statement_id) && l.property_id === p.id));
      if (!homes.length || seen < 0) continue; // never on this agent's statements
      let balance = 0;
      let last = null;
      const short = [];
      for (const m of settled.slice(seen)) {
        const due = rentDue(homes, m, increases);
        const got = sum(mine.filter((l) => m.ids.includes(l.statement_id) && l.property_id === p.id && l.category === 'Rent'), (l) => Number(l.amount));
        balance = Math.max(round2(balance + due - got), -due);
        if (due - got > tolerance) { short.push(m); last = m; }
        if (balance <= tolerance) short.length = 0;
      }
      const monthly = homes.filter((t) => ['current', 'periodic'].includes(t.status)).reduce((t, x) => t + (monthlyRent(x) || 0), 0);
      const weekly = homes.some((t) => ['weekly', 'four_weekly'].includes(t.rent_frequency));
      if (!last || balance <= (weekly ? Math.max(tolerance, monthly * 0.25) : tolerance)) continue;
      const when = short.length ? (short.length === 1 ? `in ${monthName(short[0].end)}` : `since ${monthName(short[0].end)}`) : `by ${monthName(last.end)}`;
      add({
        key: `rent:${agent}:${p.id}:${last.end.slice(0, 7)}`, kind: 'rent', agent, property_id: p.id, amount: balance, fresh: last.end >= fresh,
        title: `Rent short at ${p.name}`,
        detail: `${gbp(balance)} less than the tenancy says ${when}.${monthly && balance >= monthly * 3 && p.nation === 'england' ? ' That is three months or more: see Rental rules, Ending a tenancy.' : ''}`,
        ask: `${p.name}: the statements show ${gbp(balance)} less rent than I expected ${when}. Is the tenant behind, and what is being done about it?`,
        href: `#/property/${p.id}/tenancy`,
      });
    }

    // ---- Management fees against the agreed percentage ----
    const agreed = terms.has(agent) && terms.get(agent) !== null ? Number(terms.get(agent)) : Number(settings.letting_agent_fee?.percentOfRent) || null;
    const isExtra = (l) => (cfg.extraFeeWords || []).some((w) => words(l.description).includes(words(w)));
    const fees = mine.filter((l) => l.category === 'Letting agent fees');
    const over = [];
    for (const s of posted) {
      const own = new Set(fees.filter((l) => l.statement_id === s.id && !isExtra(l) && l.property_id).map((l) => l.property_id));
      for (const pid of own) {
        const fee = -sum(fees.filter((l) => l.statement_id === s.id && l.property_id === pid && !isExtra(l)), (l) => Number(l.amount));
        const rent = sum(mine.filter((l) => l.statement_id === s.id && l.property_id === pid && l.category === 'Rent'), (l) => Number(l.amount));
        if (agreed !== null && fee > 0) over.push({ s, pid, fee, rent, due: round2((Math.max(0, rent) * agreed) / 100) });
      }
    }
    const recent = over.filter((o) => day.get(o.s.id) >= fresh);
    const excess = recent.filter((o) => o.fee - o.due > tolerance);
    if (excess.length) {
      const extra = sum(excess, (o) => o.fee - o.due);
      const rates = recent.filter((o) => o.rent > 0).map((o) => Math.round((o.fee / o.rent) * 1000) / 10);
      const steady = rates.length > 1 && excess.length === recent.length && Math.max(...rates) - Math.min(...rates) <= 0.3;
      const latest = excess.map((o) => day.get(o.s.id)).sort().at(-1);
      const none = excess.filter((o) => o.rent <= 0).length;
      add({
        key: `fee:${agent}:${latest.slice(0, 7)}`, kind: 'fee', agent, amount: extra,
        title: `Fees above ${agreed}%`,
        detail: `${gbp(extra)} over ${agreed}% of rent on ${plural(excess.length, 'charge')}${none ? `, ${none} of them with no rent received` : ''}.${steady ? ` It is always about ${rates[0]}%, so check your agreement: the figure here may be wrong.` : ''}`,
        ask: `Management fees: I make them ${gbp(extra)} more than the agreed ${agreed}% of rent (${excess.slice(0, 4).map((o) => `${prop.get(o.pid)?.name || 'no property'}, ${monthName(day.get(o.s.id))}: ${gbp(o.fee)} on ${gbp(o.rent)} rent`).join('; ')}). Could you check and refund any difference?`,
        href: '#/finance/statements',
      });
    }
    for (const l of fees.filter((x) => isExtra(x) && Number(x.amount) < 0)) {
      const name = prop.get(l.property_id)?.name;
      add({
        key: `extra:${l.id}`, kind: 'extra_fee', agent, property_id: prop.has(l.property_id) ? l.property_id : null, amount: Math.abs(Number(l.amount)), fresh: day.get(l.statement_id) >= fresh,
        title: `Extra fee${name ? ` at ${name}` : ''}`, detail: `“${l.description}”, ${gbp(Math.abs(Number(l.amount)))} in ${monthName(day.get(l.statement_id))}. Check you agreed to it.`,
        ask: `${name ? `${name}: ` : ''}you charged ${gbp(Math.abs(Number(l.amount)))} for “${l.description}” in ${monthName(day.get(l.statement_id))}. Where in our agreement is this fee?`,
        href: `#/statement/${l.statement_id}`,
      });
    }

    // ---- The same charge twice, but not a regular one ----
    const costs = mine.filter((l) => Number(l.amount) < 0 && l.property_id && !(l.category === 'Letting agent fees' && !isExtra(l)));
    const same = new Map();
    for (const l of costs) {
      const k = [l.property_id, words(l.description), Number(l.amount)].join('|');
      same.set(k, [...(same.get(k) || []), l]);
    }
    for (const group of same.values()) {
      if (group.length !== 2) continue;
      const [a, b] = group.sort((x, y) => (day.get(x.statement_id) < day.get(y.statement_id) ? -1 : 1));
      if (between(day.get(a.statement_id), day.get(b.statement_id)) > 45) continue;
      const name = prop.get(b.property_id)?.name;
      if (!name) continue;
      add({
        key: `dup:${b.id}`, kind: 'duplicate', agent, property_id: b.property_id, amount: Math.abs(Number(b.amount)), fresh: day.get(b.statement_id) >= fresh,
        title: `Charged twice? ${name}`, detail: `“${b.description}”, ${gbp(Math.abs(Number(b.amount)))}, appears in ${a.statement_id === b.statement_id ? `${monthName(day.get(b.statement_id))} twice` : `${monthName(day.get(a.statement_id))} and ${monthName(day.get(b.statement_id))}`}.`,
        ask: `${name}: “${b.description}” for ${gbp(Math.abs(Number(b.amount)))} appears twice. Is one of them a mistake?`, href: `#/statement/${b.statement_id}`,
      });
    }

    // ---- Repairs over the limit that were not agreed ----
    for (const l of mine.filter((x) => x.category === 'Repairs' && Number(x.amount) < 0 && prop.has(x.property_id))) {
      const d = day.get(l.statement_id);
      const limit = Number((d >= fresh ? settings : {}).approval_limits?.repairGbp) || 0;
      const cost = Math.abs(Number(l.amount));
      if (!limit || cost <= limit || agreedPrices.some((x) => x.property_id === l.property_id && Number(x.accepted?.amount) * (x.accepted?.plusVat ? 1 + (Number(settings.maintenance?.vatPercent) || 0) / 100 : 1) >= cost - 0.01)) continue;
      const name = prop.get(l.property_id).name;
      add({
        key: `repair:${l.id}`, kind: 'repair_limit', agent, property_id: l.property_id, amount: cost,
        title: `Repair over your limit at ${name}`, detail: `“${l.description}”, ${gbp(cost)} in ${monthName(d)}. Your limit is ${gbp(limit)} and no agreed quote is recorded.`,
        ask: `${name}: “${l.description}” cost ${gbp(cost)}, over my ${gbp(limit)} approval limit. Could you send the invoice, and tell me who approved it?`, href: `#/statement/${l.statement_id}`,
      });
    }

    // ---- Statements missing or late ----
    const looksAfter = managed.some((p) => tenancies.some((t) => t.property_id === p.id && ['current', 'periodic'].includes(t.status)));
    for (let i = 1; i < periods.length; i++) {
      if (between(periods[i - 1].end, periods[i].start) <= 20) continue;
      add({
        key: `gap:${agent}:${periods[i - 1].end.slice(0, 7)}`, kind: 'statement', agent, title: 'Statement missing', fresh: periods[i].start >= fresh,
        detail: `Nothing between ${ukDate(periods[i - 1].end)} and ${ukDate(periods[i].start)}.`,
        ask: `I have no statement for ${ukDate(addDays(periods[i - 1].end, 1))} to ${ukDate(addDays(periods[i].start, -1))}. Could you send it?`, href: '#/finance/statements',
      });
    }
    const end = periods.at(-1)?.end;
    const expected = end ? addDays(end, 31 + Number(cfg.statementGraceDays ?? 10)) : null;
    if (looksAfter && periods.length >= 2 && on > expected) {
      add({
        key: `late:${agent}:${end.slice(0, 7)}`, kind: 'statement', agent, title: 'Statement late',
        detail: `The last one ran to ${ukDate(end)}. If it has arrived, add it in Finance › Agents.`,
        ask: `The last statement I have runs to ${ukDate(end)}. Could you send the next one?`, href: '#/finance/statements',
      });
    }
  }

  // ---- Repairs going nowhere ----
  const slow = (await db.query(
    `SELECT m.project_id, m.created_at::date::text AS since, j.name, p.id AS property_id, p.name AS property_name, p.letting_agent_id
       FROM maintenance_jobs m JOIN projects j ON j.id = m.project_id JOIN properties p ON p.id = j.property_id
      WHERE m.closed_at IS NULL AND NOT m.paused AND m.needs IS NULL AND j.deleted_at IS NULL AND p.status <> 'sold' AND p.letting_agent_id IS NOT NULL AND m.created_at::date <= $1`,
    [addDays(on, -Number(cfg.slowRepairDays ?? 28))])).rows;
  for (const j of slow) {
    const status = await jobStatus(db, j.project_id);
    if (status.pending.length || !status.waiting) continue; // your turn, not theirs
    const d = between(j.since, on);
    add({
      key: `slow:${j.project_id}`, kind: 'slow_repair', agent: lead(j.letting_agent_id), property_id: j.property_id, title: `Slow repair at ${j.property_name}`,
      detail: `${j.name}: ${d} days and still waiting for ${status.waiting}.`, ask: `${j.property_name}: ${j.name} was reported ${d} days ago and I am still waiting for ${status.waiting}. When will it be done?`, href: `#/project/${j.project_id}`,
    });
  }

  // ---- Rent below similar homes nearby ----
  for (const t of tenancies.filter((x) => ['current', 'periodic'].includes(x.status) && monthlyRent(x))) {
    const p = prop.get(t.property_id);
    const agent = t.agent_contact_id || p?.letting_agent_id;
    if (!p || !agent) continue;
    const near = await localRent(db, p, { on, settings });
    if (!near.middle) continue;
    const { middle, sector } = near;
    const rent = monthlyRent(t);
    if (rent >= middle * (1 - Number(cfg.lowRentPercent ?? 10) / 100)) continue;
    if (p.nation === 'england') {
      const last = (increases.get(t.id) || []).map((i) => i.starts_on).sort().at(-1) || null;
      if (rentIncrease({ tenancy: t, lastIncrease: last, noticeOn: on, noticeMonths: settings.rental_law?.rentNoticeMonths }).earliest > addDays(on, 120)) continue;
    }
    add({
      key: `low:${t.id}:${rent}`, kind: 'low_rent', agent, property_id: p.id, amount: round2((middle - rent) * 12),
      title: `Rent may be low at ${p.name}`, detail: `${gbp(rent)} a month. ${near.count} adverts for ${plural(p.beds, 'bedroom')} in ${sector} have a middle asking rent of ${gbp(middle)}.`,
      ask: `${p.name}: the rent is ${gbp(rent)} a month, but similar homes nearby are advertised at about ${gbp(middle)}. What do you think the market rent is?`, href: p.nation === 'england' ? '#/rental-rules/requests' : `#/property/${p.id}/tenancy`,
    });
  }
  return out;
}

/** Bring the saved list up to date: new questions in, answered ones out. Your decisions are kept. */
export async function scanAgents(db, { on = calendarDay(new Date()) } = {}) {
  const found = await findQuestions(db, { on });
  await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('agent_findings'))");
    const saved = new Map((await tx.query('SELECT id, key, status, agent_contact_id FROM agent_findings')).rows.map((r) => [r.key, r]));
    // A question you dealt with under one person at the agency stays dealt with under the agency.
    const { lead } = await agencies(tx);
    for (const r of [...saved.values()]) {
      const to = lead(r.agent_contact_id);
      const key = r.key.replace(`:${r.agent_contact_id}:`, `:${to}:`);
      if (to === r.agent_contact_id || saved.has(key) && key !== r.key) continue;
      await tx.query('UPDATE agent_findings SET key = $2, agent_contact_id = $3 WHERE id = $1', [r.id, key, to]);
      saved.delete(r.key);
      saved.set(key, { ...r, key, agent_contact_id: to });
    }
    for (const f of found) {
      const old = saved.get(f.key);
      if (!old && !f.fresh) continue;
      await tx.query(
        `INSERT INTO agent_findings (id, key, kind, agent_contact_id, property_id, title, detail, ask, amount, href) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (key) DO UPDATE SET agent_contact_id=$4, title=$6, detail=$7, ask=$8, amount=$9, href=$10, updated_at=now(),
           status = CASE WHEN agent_findings.status = 'gone' THEN 'open' ELSE agent_findings.status END`,
        [newId(), f.key, f.kind, f.agent, f.property_id, f.title, f.detail, f.ask, f.amount, f.href]);
    }
    // The daily chaser may already have asked about a repair: it uses the same key.
    await tx.query(`UPDATE agent_findings f SET approval_id = a.id FROM approvals a
      WHERE f.kind = 'repair_limit' AND f.approval_id IS NULL AND a.dedupe_key = f.key AND a.status IN ('pending', 'approved', 'done')`);
    const keys = found.map((f) => f.key);
    await tx.query("UPDATE agent_findings SET status = 'gone', updated_at = now() WHERE status = 'open' AND NOT (key = ANY($1))", [keys]);
  });
}

/** Where each question stands. A refused or expired email puts it back to ask. */
const LIST = `SELECT f.*, c.name AS agent_name, c.company AS agent_company, c.email AS agent_email, a.executed_at,
    CASE WHEN f.status <> 'open' THEN f.status WHEN a.status IN ('pending', 'approved') AND (a.status = 'approved' OR a.expires_at IS NULL OR a.expires_at > now()) THEN 'drafted'
         WHEN a.status = 'done' THEN 'asked' ELSE 'open' END AS state
  FROM agent_findings f JOIN contacts c ON c.id = f.agent_contact_id LEFT JOIN approvals a ON a.id = f.approval_id`;
const askedOn = (f) => (f.executed_at ? calendarDay(new Date(f.executed_at)) : null);

export async function agentWatch(db, { on = calendarDay(new Date()) } = {}) {
  const settings = await latestSettings(db);
  const again = Number(settings.agent_watch?.askAgainDays ?? 10);
  const rows = (await db.query(`${LIST} WHERE f.status <> 'gone' ORDER BY f.kind = 'low_rent', f.amount DESC NULLS LAST, f.created_at`)).rows;
  const agency = await agencies(db);
  const terms = agencyTerms((await db.query('SELECT contact_id, fee_percent FROM agent_terms')).rows, agency);
  const agents = new Map();
  /** The agency's entry. `name` is who an email goes to. */
  const entry = (id) => {
    const g = agency.of(id);
    if (!g) return null;
    if (!agents.has(g.lead.id)) agents.set(g.lead.id, { id: g.lead.id, name: g.lead.name, company: g.name, email: g.lead.email, items: [] });
    return agents.get(g.lead.id);
  };
  for (const r of rows) {
    const { ask: _a, executed_at: _e, agent_name: _n, agent_company: _c, agent_email: _m, ...item } = r;
    entry(r.agent_contact_id)?.items.push({ ...item, asked_on: askedOn(r), overdue: r.state === 'asked' && addDays(askedOn(r), again) <= on });
  }
  const named = (await db.query("SELECT DISTINCT c.id FROM contacts c JOIN properties p ON p.letting_agent_id = c.id WHERE p.status <> 'sold' AND c.deleted_at IS NULL")).rows;
  for (const c of named) entry(c.id);
  return {
    default_fee: settings.letting_agent_fee?.percentOfRent ?? null,
    agents: [...agents.values()].map((a) => ({ ...a, fee_percent: terms.get(a.id) ?? null })).sort((a, b) => b.items.filter((i) => i.status === 'open').length - a.items.filter((i) => i.status === 'open').length || a.name.localeCompare(b.name)),
    no_beds: (await db.query("SELECT count(*)::int AS n FROM properties p WHERE p.beds IS NULL AND p.status <> 'sold' AND EXISTS (SELECT 1 FROM tenancies t WHERE t.property_id = p.id AND t.status IN ('current', 'periodic'))")).rows[0].n,
  };
}

export async function decideFinding(db, id, status, { actor }) {
  if (!['open', 'dismissed', 'sorted'].includes(status)) throw badRequest('Choose sorted, not a problem or put back');
  return db.transaction(async (tx) => {
    const before = (await tx.query("SELECT * FROM agent_findings WHERE id = $1 AND status <> 'gone' FOR UPDATE", [id])).rows[0];
    if (!before) throw notFound('That question is no longer there');
    const after = (await tx.query('UPDATE agent_findings SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, status])).rows[0];
    await audit(tx, { actor, action: 'update', recordType: 'agent_finding', recordId: id, before, after });
    return after;
  });
}

export async function saveAgentTerms(db, contactId, body, { actor }) {
  if (!(await db.query('SELECT 1 FROM contacts WHERE id = $1 AND deleted_at IS NULL', [contactId])).rows[0]) throw notFound('Agent not found');
  const blank = body.fee_percent === null || body.fee_percent === undefined || body.fee_percent === '';
  const fee = blank ? null : Number(body.fee_percent);
  if (!blank && !(fee >= 0 && fee <= 100)) throw badRequest('The fee is a percentage from 0 to 100');
  // One fee for the agency, kept on its lead contact.
  const group = (await agencies(db)).of(contactId);
  if (group) {
    contactId = group.lead.id;
    await db.query('UPDATE agent_terms SET fee_percent = NULL, updated_at = now() WHERE contact_id = ANY($1) AND contact_id <> $2', [group.members.map((c) => c.id), contactId]);
  }
  const before = (await db.query('SELECT * FROM agent_terms WHERE contact_id = $1', [contactId])).rows[0] || null;
  const after = (await db.query('INSERT INTO agent_terms (contact_id, fee_percent) VALUES ($1,$2) ON CONFLICT (contact_id) DO UPDATE SET fee_percent=$2, updated_at=now() RETURNING *', [contactId, fee])).rows[0];
  await audit(db, { actor, action: before ? 'update' : 'create', recordType: 'agent_terms', recordId: contactId, before, after });
  await scanAgents(db);
  return after;
}

/** One email with the chosen questions, for approval. */
export async function draftQuestions(db, ids, { actor, notify = null, on = calendarDay(new Date()), by = {}, scheduled = false }) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50) throw badRequest('Choose what to ask about');
  if (!scheduled) await scanAgents(db, { on }); // never ask about something already put right
  const settings = await latestSettings(db);
  const tpl = settings.chaser_templates || {};
  const { approval } = await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('agent_findings'))");
    const rows = (await tx.query(`${LIST} WHERE f.id = ANY($1) AND f.status = 'open' ORDER BY f.kind = 'low_rent', f.amount DESC NULLS LAST, f.created_at`, [ids.map(String)])).rows.filter((r) => r.state !== 'drafted');
    if (!rows.length) throw badRequest('These have been answered or are already in an email waiting for you');
    if (new Set(rows.map((r) => r.agent_contact_id)).size > 1) throw badRequest('Choose questions for one agent at a time');
    const a = rows[0];
    if (scheduled) {
      const delay = Number(settings.agent_watch?.askAgainDays ?? 10);
      const eligible = rows.filter(r => !r.approval_id || (r.state==='asked' && r.executed_at && addDays(askedOn(r),delay)<=on));
      const lastAsked=eligible.filter(r=>r.executed_at).map(r=>new Date(r.executed_at)).sort((a,b)=>a-b)[0];
      if (lastAsked && (await tx.query(`SELECT id FROM emails WHERE direction='in' AND lower(from_address)=lower($1)
          AND received_at>$2 LIMIT 1`,[a.agent_email,lastAsked])).rows.length) return {approval:null};
      if (!eligible.length) return { approval: null };
      rows.splice(0,rows.length,...eligible);
      if (!(await tx.query('SELECT id FROM contacts WHERE id=$1 AND deleted_at IS NULL AND email=$2',[a.agent_contact_id,a.agent_email])).rows.length) return { approval: null };
    }
    if (!a.agent_email) throw badRequest(`Add an email address for ${a.agent_name} first`);
    const items = rows.map((r) => `- ${r.ask}${r.state === 'asked' ? ` (I first asked on ${ukDate(askedOn(r))}.)` : ''}`).join('\n');
    const vars = { agent: firstName(a.agent_name), items, replyBy: ukDate(addDays(on, Number(settings.agent_watch?.replyDays ?? 7))), signoff: tpl.signoff || '' };
    const made = await createApproval(tx, {
      kind: 'email', executor: settings.chasers?.executor || 'n8n', title: `Ask ${a.agent_name} ${plural(rows.length, 'question')}`, summary: rows.map(r => (scheduled && r.state==='asked' ? 'Still unresolved since '+ukDate(askedOn(r))+'. ' : '')+r.title+(scheduled?' — '+r.detail:'')).join('\n'),
      payload: { to: a.agent_email, subject: fill(tpl.watchSubject, vars), body: fill(tpl.watchBody, vars) }, record_type: 'contact', record_id: a.agent_contact_id, dedupe_key: `agent_watch:${newId()}`,
    }, { actor, ...by });
    await tx.query('UPDATE agent_findings SET approval_id = $2, updated_at = now() WHERE id = ANY($1)', [rows.map((r) => r.id), made.id]);
    return { approval: made };
  });
  return approval ? notifyApproval(db, approval, notify) : null;
}

/** One line for each agent on Today and the bell: something to ask, or no answer yet. */
export async function agentAttention(db, { on, settings }) {
  const again = Number(settings.agent_watch?.askAgainDays ?? 10);
  const rows = (await db.query(`${LIST} WHERE f.status = 'open'`)).rows;
  const { lead, of } = rows.length ? await agencies(db) : {};
  const agents = new Map();
  for (const r of rows) {
    const silent = r.state === 'asked' && addDays(askedOn(r), again) <= on;
    if (r.state !== 'open' && !silent) continue;
    const id = lead(r.agent_contact_id);
    const a = agents.get(id) || { id, name: of(id)?.name || r.agent_name, list: [], silent: 0, created_at: r.created_at };
    a.list.push(r);
    a.silent += silent ? 1 : 0;
    agents.set(a.id, a);
  }
  return [...agents.values()].map((a) => {
    const money = sum(a.list.filter((r) => r.kind !== 'low_rent'), (r) => Number(r.amount) || 0);
    const titles = a.list.sort((x, y) => (x.kind === 'low_rent') - (y.kind === 'low_rent') || (Number(y.amount) || 0) - (Number(x.amount) || 0)).map((r) => r.title);
    return {
      id: a.id, created_at: a.created_at, silent: a.silent === a.list.length,
      title: a.silent === a.list.length ? `No answer from ${a.name}` : `${plural(a.list.length, 'question')} for ${a.name}`,
      detail: `${money ? `${gbp(money)} to check. ` : ''}${titles[0]}${titles.length > 1 ? ` and ${titles.length - 1} more` : ''}`,
    };
  });
}

// Recheck unresolved questions at the Maestro cadence. The advisory lock in
// draftQuestions rechecks eligibility after concurrent scans or manual drafts.
export async function coordinateAgents(db,{on=calendarDay(new Date())}={}){
  await scanAgents(db,{on});
  const {agents}=await agentWatch(db,{on});
  let drafted=0,failed=0;
  for(const agent of agents){
    const ids=agent.items.filter(i=>i.status==='open'&&(!i.approval_id||i.overdue)).slice(0,50).map(i=>i.id);
    if(!ids.length)continue;
    if(!agent.email){failed++;continue;}
    try{
      const draft=await draftQuestions(db,ids,{actor:'Maestro',by:{way:'assistant'},on,scheduled:true});
      if(draft)drafted++;
    }catch(error){
      failed++;
      await audit(db,{actor:'Maestro',action:'review',recordType:'contacts',recordId:agent.id,after:{why:'Agent questions remain unresolved. No draft was confirmed.',error:error.message}});
    }
  }
  return {drafted,failed};
}
