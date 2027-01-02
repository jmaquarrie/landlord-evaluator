// The daily brief: the few things worth doing first, out of everything the app knows.
//
// Ranking is a fixed sum, not AI: points for the kind of thing (setting `daily_brief.points`), for how
// close its deadline is and for the money at stake. "Not useful" takes points off that kind for the
// person who said it, but never off anything with a legal deadline. Any item can be put off or ignored
// (F-481): that only takes it out of the brief. The full list, the bell and the calendar still show it.
import { calendarDay } from '../../../src/lib/calendar.js';
import { portfolioAdvice } from './advice.js';
import { attentionEmails, attentionRuns, attentionScope, dueItems } from './attention.js';
import { approvalArea, can } from './areaRules.js';
import { audit } from './audit.js';
import { badRequest, notFound } from './errors.js';
import { newId } from './ids.js';
import { duePhrase, userKeyOf } from './notifications.js';
import { otherTasks, projectOffer } from './projectReminders.js';
import { latestSettings } from './settings.js';

export const LEGAL = new Set(['deposit', 'compliance', 'rental_rule', 'filing']);
export const KIND_LABELS = {
  deposit: 'Deposits', compliance: 'Certificates', rental_rule: 'Rental rules', filing: 'Company filings', email_urgent: 'Urgent emails',
  call_urgent: 'Urgent calls', insurance: 'Insurance', loan: 'Mortgages', payment_missing: 'Missing payments', maintenance: 'Repairs',
  agent_watch: 'Letting agent questions', email_unsent: 'Emails not sent', backup_late: 'Backups', email: 'Emails', recipe: 'Recipes', tenancy: 'Tenancies', empty_visit: 'Empty properties', scan: 'Scans', opportunity: 'Opportunities',
  advice: 'What to do with a property', task: 'Tasks', details: 'Missing details', follow_up: 'Follow-ups',
};
const PER_KIND = 2;
const NUMBERS = { items: 5, urgentDays: 3, notUsefulDays: 90, minGainGbp: 1000 };

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const at = (path, id) => `#/${path}/${encodeURIComponent(id)}`;
const lower = (s) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const list = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
export const sentences = (...parts) => parts.filter(Boolean).map((p) => (/[.?!]$/.test(p) ? p : `${p}.`)).join(' ');

/** The `daily_brief` setting with anything missing or out of range put right. */
export function briefConfig(settings = {}) {
  const raw = settings.daily_brief || {};
  const n = Object.fromEntries(Object.entries(NUMBERS).map(([k, v]) => [k, raw[k] != null && Number(raw[k]) >= 0 ? Number(raw[k]) : v]));
  const time = (v, fallback) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v || '') ? v : fallback);
  return {
    ...n, items: Math.max(1, Math.min(10, Math.round(n.items))), notUsefulDays: Math.max(1, Math.round(n.notUsefulDays)),
    briefAt: time(raw.briefAt, '07:30'), quietFrom: time(raw.quietFrom, '21:00'), quietTo: time(raw.quietTo, '07:30'), points: raw.points || {},
  };
}

/** A due item's kind in the brief. Renewals split by what they are, because the risk differs. */
function kindOf(i) {
  if (i.type === 'task_due') return 'task';
  if (i.type !== 'renewal_due') return i.type;
  if (i.record_type === 'entity') return 'filing';
  if (i.record_type === 'tenancy') return i.deposit ? 'deposit' : 'tenancy';
  return i.record_type;
}

/** Why it matters. The date has its own label, so it isn't repeated here. */
function dueWhy(kind, i) {
  switch (kind) {
    case 'deposit': return sentences('No protection date is recorded', 'Protecting it late can bring a penalty');
    case 'rental_rule': return sentences('Legal rule', i.detail);
    case 'filing': return sentences(i.detail, 'Filing late can bring a penalty');
    case 'insurance': return sentences(i.detail, 'Cover stops if it is not renewed');
    case 'loan': return sentences(i.detail, /^Fixed/.test(i.title) ? 'The lender’s standard rate usually applies after it ends' : 'The balance has to be repaid or refinanced by then');
    default: return sentences(i.detail);
  }
}

/** What an ignored item was about. A renewal or legal date that moves on is something new. */
const partOf = (i) => (LEGAL.has(i.kind) || ['insurance', 'loan'].includes(i.kind) ? `${i.key}@${i.due_on || ''}` : i.key);

/** One line for each property's certificates, so a new property doesn't fill the whole brief. */
function certificates(items, day) {
  const groups = new Map();
  for (const i of items) groups.set(i.property_id, [...(groups.get(i.property_id) || []), i]);
  return [...groups.values()].map((g) => {
    const names = g.map((i) => i.title.split(' · ')[0]);
    const place = g[0].title.split(' · ').slice(1).join(' · ');
    const missing = g.filter((i) => i.status === 'missing').length;
    const dates = g.map((i) => i.due_on).filter(Boolean).sort();
    const due = dates[0] || null;
    const first = g.find((i) => i.due_on === due && due);
    return {
      group: `compliance:${g[0].property_id}`, parts: g.map((i) => `${i.rule_key}@${i.due_on || ''}`),
      key: `compliance:${g[0].property_id}:${g.map((i) => i.rule_key).sort().join('+')}`, kind: 'compliance', due_on: due,
      title: `${g.length > 2 ? `${g.length} certificates` : list(names.map((n, x) => (x ? lower(n) : n)))} · ${place}`,
      why: sentences('Legal check', g.length === 1 && g[0].licence ? g[0].detail : missing && (g.length === 1 ? 'No certificate recorded' : `${missing} with no certificate recorded`),
        due && g.length > 1 && `${names[g.indexOf(first)]}: ${lower(duePhrase(due, day))}`,
        g.length === 1 && !g[0].licence && g[0].status === 'requested' && 'Requested from the letting agent'),
      action: { label: 'Open certificates', href: g[0].href }, entity_id: g[0].entity_id, property_id: g[0].property_id, missing: missing > 0,
    };
  });
}

const DUE_ACTIONS = { task_due: 'Open task', follow_up: 'Open contact', payment_missing: 'Check the bank' };

async function dueCandidates(db, opts, day) {
  const items = (await dueItems(db, opts)).filter((i) => i.alert);
  return [
    ...certificates(items.filter((i) => i.type === 'compliance'), day),
    ...items.filter((i) => i.type !== 'compliance').map((i) => {
      const kind = kindOf(i);
      return {
        key: i.key, kind, due_on: i.due_on || null, title: i.title, why: dueWhy(kind, i), money: i.amount || 0,
        high: i.priority === 'high' || i.priority === 'urgent', action: { label: DUE_ACTIONS[i.type] || i.open || 'Open', href: i.href },
        entity_id: i.entity_id, property_id: i.property_id,
      };
    }),
  ];
}

async function inboxCandidates(db, { ids, propertyId, access }) {
  const params = [];
  const where = [];
  if (propertyId) where.push(`c.property_id = $${params.push(propertyId)}`);
  else if (ids) where.push(`p.entity_id = ANY($${params.push(ids)})`);
  const [emails, runs, calls, oppRow] = await Promise.all([
    can(access, 'email') ? attentionEmails(db, { ids, propertyId }) : [],
    can(access, 'recipes') ? attentionRuns(db, { ids, propertyId }) : [],
    !can(access, 'calls') ? [] : db.query(`SELECT c.id, c.summary, c.from_number, ct.name AS contact_name, p.name AS property_name, p.entity_id, c.property_id
        FROM call_records c LEFT JOIN contacts ct ON ct.id = c.contact_id LEFT JOIN properties p ON p.id = c.property_id
       WHERE c.inbox_state = 'new' AND (c.remind_at IS NULL OR c.remind_at <= now()) AND c.triage->>'urgency' = 'urgent'${where.map((w) => ` AND ${w}`).join('')} ORDER BY c.started_at DESC LIMIT 20`, params).then((r) => r.rows),
    (!propertyId && can(access, 'deals')) ? db.query("SELECT count(*)::int AS n FROM deal_candidates WHERE status = 'new'").then((r) => r.rows[0]).catch(() => ({ n: 0 })) : { n: 0 },
  ]);
  const newOpps = Number(oppRow?.n || 0);
  return [
    ...emails.map((e) => ({
      key: `email:${e.id}`, kind: e.needs_attention && e.attention_level === 'urgent' ? 'email_urgent' : 'email', due_on: null,
      title: e.subject || '(no subject)', why: sentences(`From ${e.from_name || e.from_address}`, e.attention_reason || (e.remind_at ? 'You asked to be reminded' : 'It needs a reply')),
      action: { label: 'Open email', href: at('email', e.id) }, entity_id: e.property_entity_id, property_id: e.property_id,
    })),
    ...runs.map((r) => ({
      key: `recipe:${r.id}`, kind: 'recipe', due_on: null, title: [r.recipe_name || 'Recipe', r.property_name].filter(Boolean).join(' · '),
      why: sentences(r.status === 'awaiting_approval' ? 'It is waiting for your answer before it goes on' : r.ai_review?.summary || 'Its last check found something to look at'),
      action: { label: 'Review run', href: at('recipes/runs', r.id) }, entity_id: r.property_entity_id, property_id: r.property_id,
    })),
    ...calls.map((c) => ({
      key: `call:${c.id}`, kind: 'call_urgent', due_on: null, title: `Urgent call · ${c.contact_name || c.from_number || 'Unknown caller'}`,
      why: sentences(c.property_name, c.summary || 'No summary yet'), action: { label: 'Open call', href: at('calls', c.id) }, entity_id: c.entity_id, property_id: c.property_id,
    })),
    ...(newOpps > 0 ? [{
      key: 'opportunities:new', kind: 'opportunity', due_on: null,
      title: `${newOpps} new opportunity ${newOpps === 1 ? 'match' : 'matches'} to review`,
      why: 'Listings matched your saved searches and have not been reviewed yet.',
      action: { label: 'Open opportunities', href: '#/deal-inbox?status=new' },
      entity_id: null, property_id: null,
    }] : []),
  ];
}

/** The biggest gain on offer, and details the app needs before it can warn about dates or work out options. */
async function planningCandidates(db, { ids, propertyId, day, cfg }) {
  const params = [];
  const where = ["p.status <> 'sold'"];
  if (ids) where.push(`p.entity_id = ANY($${params.push(ids)})`);
  if (propertyId) where.push(`p.id = $${params.push(propertyId)}`);
  const [advice, { rows: props }] = await Promise.all([
    portfolioAdvice(db, { on: day, entityIds: ids, forBrief: true }),
    db.query(`SELECT p.id, p.name, p.entity_id,
          EXISTS (SELECT 1 FROM insurance_policies i WHERE i.property_id = p.id) AS insured,
          EXISTS (SELECT 1 FROM insurance_policies i WHERE i.property_id = p.id AND i.renews_on IS NOT NULL) AS renewal,
          EXISTS (SELECT 1 FROM loans l WHERE l.property_id = p.id AND coalesce(l.balance, 1) > 0 AND l.fixed_until IS NULL AND l.term_end IS NULL) AS undated
        FROM properties p WHERE ${where.join(' AND ')} ORDER BY p.name`, params),
  ]);
  const out = [];
  const due = await db.query(`SELECT t.id,p.id AS property_id,p.name,p.entity_id FROM tenancies t
    JOIN properties p ON p.id=t.property_id WHERE ${where.join(' AND ')} AND t.status IN ('current','periodic') AND t.rent>0
    AND NOT EXISTS (SELECT 1 FROM freeagent_connections fc WHERE fc.entity_id=p.entity_id)
    AND (t.start_on IS NULL OR t.start_on <= $${params.length+1}::date)
    AND (t.ended_on IS NULL OR t.ended_on >= $${params.length+1}::date)
    AND least(coalesce(t.rent_due_day,1),extract(day from (date_trunc('month',$${params.length+1}::date)+interval '1 month - 1 day'))) = extract(day from $${params.length+1}::date)`, [...params,day]);
  for (const t of due.rows) out.push({key:'rent-review:'+t.id+':'+day.slice(0,7),kind:'rent',due_on:day,
    title:'Review and reconcile rent · '+t.name, why:'Rent is due today. Match the receipt against the tenancy and check any agent deductions.',
    action:{label:'Reconcile rent',href:'#/finance/rent-ledger'},property_id:t.property_id,entity_id:t.entity_id});
  const known = new Map(advice.map((a) => [a.property_id, a]));
  const best = advice.find((a) => a.pick && a.pick !== 'keep' && a.gain >= cfg.minGainGbp && a.action?.href && (!propertyId || a.property_id === propertyId));
  if (best) {
    out.push({ key: `advice:${best.property_id}:${best.pick}`, kind: 'advice', due_on: null, title: `${best.label} · ${best.name}`, why: best.why, money: best.gain,
      action: { label: 'See the figures', href: `${at('property', best.property_id)}/sell` }, entity_id: best.entity_id, property_id: best.property_id });
  }
  for (const p of props) {
    const gaps = [
      !p.insured && ['insurance', 'an insurance policy', 'insurance'], p.insured && !p.renewal && ['renewal', 'the insurance renewal date', 'insurance'],
      p.undated && ['loan', 'the date the mortgage deal ends', 'loans'],
      ...(known.get(p.id)?.missing || []).map((m) => {
        const label = m.replace(/ \(.*/, '');
        // Keep the original rent key so existing snoozes and dismissals still apply.
        return label.startsWith('the rent') ? ['the rent', label, 'tenancy'] : [label, label, 'value'];
      }),
    ].filter(Boolean);
    if (!gaps.length) continue;
    out.push({
      group: `details:${p.id}`, parts: gaps.map((g) => g[0]),
      key: `details:${p.id}:${gaps.map((g) => g[0]).sort().join('+')}`, kind: 'details', due_on: null, title: `Details missing · ${p.name}`,
      why: `Not recorded: ${list(gaps.map((g) => g[1]))}. Without ${gaps.length > 1 ? 'them' : 'it'} the app can’t warn you in time or work out your options.`,
      action: { label: 'Add details', href: `${at('property', p.id)}/${gaps[0][2]}` }, entity_id: p.entity_id, property_id: p.id,
    });
  }
  return out;
}

/** Points for one item. Pure, so the order can be tested and explained. */
export function scoreItem(item, { points, day, lessons = {} }) {
  const p = (k) => Number(points[k]) || 0;
  let score = p(item.kind);
  if (item.due_on || item.missing) {
    if (item.missing || item.due_on < day) score += p('late');
    else if (item.due_on === day) score += p('today');
    else score += [[3, 'days3'], [7, 'days7'], [30, 'days30']].filter(([n]) => item.due_on <= addDays(day, n)).map(([, k]) => p(k))[0] || 0;
  }
  if (item.high) score += p('highPriority');
  score += [[5000, 'money5000'], [1000, 'money1000'], [250, 'money250']].filter(([n]) => (item.money || 0) >= n).map(([, k]) => p(k))[0] || 0;
  if (!LEGAL.has(item.kind)) score -= p('notUseful') * Math.min(3, lessons[item.kind] || 0);
  return score;
}

/** Can't wait for the morning: a legal or money deadline that is close or gone, or something marked urgent. */
const isUrgent = (i, day, cfg) => ['email_urgent', 'call_urgent', 'payment_missing'].includes(i.kind)
  || ((LEGAL.has(i.kind) || ['insurance', 'loan'].includes(i.kind)) && Boolean(i.due_on) && i.due_on <= addDays(day, cfg.urgentDays));

/** The best `max`, at most two of a kind while there is something else to show. Legal ones are never held back. */
export function pickTop(sorted, max) {
  const count = {};
  const first = sorted.filter((i) => LEGAL.has(i.kind) || (count[i.kind] = (count[i.kind] || 0) + 1) <= PER_KIND).slice(0, max);
  const chosen = new Set([...first, ...sorted.filter((i) => !first.includes(i)).slice(0, max - first.length)]);
  return sorted.filter((i) => chosen.has(i));
}

/**
 * @param {{ access: object, user?: object|null, entityId?: string|null, propertyId?: string|null, now?: Date, quick?: boolean }} opts
 *   `quick` leaves out planning (nothing in it is urgent), for the check that runs every minute.
 */
export async function buildBrief(db, { access, user = null, entityId = null, propertyId = null, now = new Date(), priorities = false, quick = false }) {
  const settings = await latestSettings(db);
  const cfg = briefConfig(settings);
  const day = calendarDay(now);
  const ids = attentionScope(access, entityId);
  const owner = Boolean(access?.isOwner);
  const nothing = ids && !ids.length;
  const [due, inbox, planning, said, decisions] = await Promise.all([
    dueCandidates(db, { access, entityId, propertyId, now, settings }, day),
    owner ? inboxCandidates(db, { ids, propertyId, access }) : [],
    owner && !quick && !nothing && can(access, 'finance') && can(access, 'properties') ? planningCandidates(db, { ids, propertyId, day, cfg }) : [],
    db.query('SELECT item_key, kind, choice, group_key, parts FROM brief_feedback WHERE user_key = $1 AND until > $2', [userKeyOf(access, user), day]).then((r) => r.rows),
    owner ? pendingDecisions(db, { ids, access, account: user ? `user:${user.id}` : 'local-owner' }) : [],
  ]);
  const ignored = said.filter((s) => s.choice === 'ignore');
  const putOff = new Set(said.filter((s) => s.choice !== 'ignore').map((s) => s.item_key));
  const lessons = {};
  for (const s of said) if (s.choice === 'not_useful') lessons[s.kind] = (lessons[s.kind] || 0) + 1;
  const all = [...due, ...inbox, ...planning]
    .filter(i => !priorities || i.kind !== 'task' || i.high)
    .map((i) => ({ ...i, group: i.group || i.key, parts: i.parts || [partOf(i)] }))
    .map((i) => ({ ...i, legal: LEGAL.has(i.kind), urgent: isUrgent(i, day, cfg), score: scoreItem(i, { points: cfg.points, day, lessons }) }))
    .sort((a, b) => b.score - a.score || (a.due_on || '9999').localeCompare(b.due_on || '9999') || a.title.localeCompare(b.title));
  const open = all.filter((i) => !putOff.has(i.key) && !nothingNew(i, ignored));
  return { day, items: priorities ? open : pickTop(open, cfg.items), all: open, total: open.length, putOff: all.length - open.length, decisions, cfg };
}

/** Decisions waiting that this person has not put off. */
async function pendingDecisions(db, { ids, account, access }) {
  const params = [account];
  const scope = ids ? ` AND (a.entity_id IS NULL OR a.entity_id = ANY($${params.push(ids)}))` : '';
  return (await db.query(
    `SELECT a.id, a.title, a.created_at, a.way, a.kind, a.record_type, a.payload, s.until_at AS put_off_until FROM approvals a LEFT JOIN decision_snoozes s ON s.approval_id = a.id AND s.account_key = $1
      WHERE a.status = 'pending' AND (a.expires_at IS NULL OR a.expires_at > now()) AND (s.until_at IS NULL OR s.until_at <= now())${scope}
      ORDER BY a.created_at DESC LIMIT 200`, params)).rows
    .filter((a) => can(access, approvalArea(a))).map(({ kind: _k, record_type: _r, payload: _p, ...a }) => a);
}

/** What the screen and the assistant get. */
export function briefView(b) {
  return {
    day: b.day, total: b.total, put_off: b.putOff, decisions: b.decisions.length,
    items: b.items.map(({ key, kind, title, why, due_on, legal, urgent, action, property_id, entity_id }) => (
      { key, kind, label: KIND_LABELS[kind] || kind, title, why, due_on, legal, urgent, action, property_id: property_id || null, entity_id: entity_id || null })),
  };
}

const LATER = { week: (day) => addDays(day, 7), month: (day) => sameDay(day, 1), year: (day) => sameDay(day, 12) };
const FOREVER = '9999-12-31';

/** The same day `months` on, or the last day of a shorter month. */
function sameDay(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** An ignored item stays away until there is something in it that was not there before: one more certificate, or a new expiry date. */
const nothingNew = (item, ignored) => ignored.some((s) => s.group_key === item.group && (item.parts || []).every((p) => s.parts.includes(p)));

/** Puts an item that is in this person's list off, ignores it, or says it is not useful. */
export async function answerItem(db, { key, choice }, { access, user = null, actor = 'owner', now = new Date() }) {
  if (!Object.hasOwn(LATER, choice) && !['ignore', 'not_useful'].includes(choice)) throw badRequest('Choose when to be reminded, or to ignore it.');
  const b = await buildBrief(db, { access, user, now });
  const item = b.all.find((i) => i.key === key);
  if (!item) throw notFound('That is no longer in your brief.');
  if (item.legal && choice === 'not_useful') throw badRequest('This has a legal deadline, so others like it can’t be ranked lower.');
  const until = choice === 'ignore' ? FOREVER : choice === 'not_useful' ? addDays(b.day, b.cfg.notUsefulDays) : LATER[choice](b.day);
  const kept = choice === 'ignore' || choice === 'not_useful' ? choice : 'later';
  const userKey = userKeyOf(access, user);
  const { rows: [row] } = await db.query(
    `INSERT INTO brief_feedback (id, user_key, item_key, kind, title, choice, until, group_key, parts) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (user_key, item_key) DO UPDATE SET choice = EXCLUDED.choice, until = EXCLUDED.until, kind = EXCLUDED.kind, title = EXCLUDED.title, group_key = EXCLUDED.group_key, parts = EXCLUDED.parts, created_at = now()
     RETURNING id`, [newId(), userKey, item.key, item.kind, item.title.slice(0, 200), kept, until, item.group, item.parts]);
  await audit(db, { actor, action: { later: 'put_off', ignore: 'ignore', not_useful: 'not_useful' }[kept], recordType: 'brief', recordId: item.key, after: { until, title: item.title } });
  return { id: row.id, until: choice === 'ignore' ? null : until, title: item.title, choice: kept,
    deadline: item.legal && item.due_on && item.due_on > b.day && item.due_on < until ? item.due_on : null,
    project: kept === 'later' ? projectOffer(await otherTasks(db, item.key, { access })) : null };
}

/** Puts off every other open task in the project too, until the same day (F-584). `id` is the answer already given. */
export async function answerProject(db, id, { access, user = null, actor = 'owner' }) {
  const userKey = userKeyOf(access, user);
  const said = (await db.query("SELECT item_key, title, until::text AS until FROM brief_feedback WHERE id = $1 AND user_key = $2 AND choice = 'later'", [id, userKey])).rows[0];
  const project = said && await otherTasks(db, said.item_key, { access });
  if (!project) throw notFound('There is nothing else open in that project.');
  await db.query(
    `INSERT INTO brief_feedback (id, user_key, item_key, kind, title, choice, until, group_key, parts)
     SELECT x.id, $1, x.key, 'task', x.title, 'later', $2, x.key, ARRAY[x.key] FROM unnest($3::text[], $4::text[], $5::text[]) AS x(id, key, title)
     ON CONFLICT (user_key, item_key) DO UPDATE SET choice = EXCLUDED.choice, until = EXCLUDED.until, title = EXCLUDED.title, created_at = now()`,
    [userKey, said.until, project.tasks.map(() => newId()), project.tasks.map((t) => t.key), project.tasks.map((t) => t.name.slice(0, 200))]);
  await audit(db, { actor, action: 'put_off', recordType: 'projects', recordId: project.id, after: { until: said.until, tasks: project.tasks.length } });
  return { id, title: project.name, until: said.until, choice: 'later', whole: project.tasks.length + 1 };
}

/** Takes an answer back: one item, everything put off with its `project`, or everything said about a kind. Only the person's own. */
export async function takeBack(db, { id = null, kind = null, project = false }, { access, user = null, actor = 'owner' }) {
  if (project) {
    const said = (await db.query('SELECT item_key, until FROM brief_feedback WHERE id = $1 AND user_key = $2', [id, userKeyOf(access, user)])).rows[0];
    const others = said && await otherTasks(db, said.item_key, { access });
    if (others) await db.query("DELETE FROM brief_feedback WHERE user_key = $1 AND choice = 'later' AND until = $2 AND item_key = ANY($3)", [userKeyOf(access, user), said.until, others.tasks.map((t) => t.key)]);
  }
  const { rows } = await db.query(
    `DELETE FROM brief_feedback WHERE user_key = $1 AND ${id ? 'id = $2' : "kind = $2 AND choice = 'not_useful'"} RETURNING item_key, choice, title`,
    [userKeyOf(access, user), id || kind]);
  if (!rows.length) throw notFound('Nothing to undo.');
  for (const r of rows) await audit(db, { actor, action: 'restore', recordType: 'brief', recordId: r.item_key, before: r });
  return { restored: rows.length };
}

/** Kinds that rank lower because of what this person said. */
export async function learned(db, { access, user = null, now = new Date() }) {
  const { rows } = await db.query(
    "SELECT kind, count(*)::int AS count FROM brief_feedback WHERE user_key = $1 AND choice = 'not_useful' AND until > $2 GROUP BY kind ORDER BY kind",
    [userKeyOf(access, user), calendarDay(now)]);
  return rows.map((r) => ({ ...r, label: KIND_LABELS[r.kind] || r.kind }));
}
