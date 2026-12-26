// What was done about an email or a call, in order (F-563): recipes and one-shots it was put in, AI
// calls, tasks and other records made from it, tags, reminders and filing. It reads what each action
// already leaves behind (the audit trail, runs, links), so nothing has to be logged a second time.
import { emailTimeline } from './emailThreads.js';
import { describeRecord } from './agentRecords.js';
import { FULL_ACCESS } from './access.js';
import { badRequest } from './errors.js';
import { getRecord } from './records.js';

const KINDS = {
  email: { trail: ['emails', 'email'] },
  call: { trail: ['calls', 'call'] },
};
const RUN_STATE = {
  running: 'Running', waiting: 'Waiting', awaiting_approval: 'Needs your approval', paused: 'Paused',
  completed: 'Finished', failed: 'Failed', cancelled: 'Cancelled', expired: 'Ran out of time',
};

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const list = (v) => (Array.isArray(v) ? v : []);

/** What one saved change means, in plain words. Reading an email or a call is not a step. */
export function changesInWords(before = {}, after = {}) {
  const moved = (k) => Object.hasOwn(after || {}, k) && !same(before?.[k], after?.[k]);
  const out = [];
  if (moved('status')) {
    if (after.status === 'done') out.push({ text: 'Archived', icon: 'archive' });
    else if (after.status === 'ignored') out.push({ text: 'Ignored', icon: 'ban' });
    else if (['done', 'ignored'].includes(before?.status)) out.push({ text: 'Moved to To do', icon: 'refresh' });
  }
  if (moved('inbox_state')) {
    if (after.inbox_state === 'archived') out.push({ text: 'Archived', icon: 'archive' });
    else if (before?.inbox_state === 'archived') out.push({ text: 'Taken out of the archive', icon: 'refresh' });
  }
  if (moved('remind_at')) out.push(after.remind_at ? { text: 'Reminder set', until: after.remind_at, icon: 'clock' } : { text: 'Reminder cleared', icon: 'clock' });
  if (moved('tags')) {
    const [was, now] = [list(before?.tags), list(after.tags)];
    // A via- tag only says why the email was brought in.
    const added = now.filter((t) => !was.includes(t) && !t.startsWith('via-'));
    const gone = was.filter((t) => !now.includes(t) && !t.startsWith('via-'));
    if (added.length) out.push({ text: `Tagged ${added.map((t) => `#${t}`).join(' ')}`, icon: 'note' });
    if (gone.length) out.push({ text: `Tag removed: ${gone.map((t) => `#${t}`).join(' ')}`, icon: 'note' });
  }
  for (const [k, what, path] of [['property_id', 'property', 'property'], ['deal_id', 'opportunity', 'deal'], ['contact_id', 'contact', 'contact'], ['company_id', 'company', 'company'], ['project', 'project', 'project']]) {
    if (moved(k)) out.push(after[k] ? { text: `Linked to ${what === 'opportunity' ? 'an' : 'a'} ${what}`, href: `#/${path}/${after[k]}`, icon: 'link' } : { text: `Link to the ${what} removed`, icon: 'link' });
  }
  if (moved('resolved') && moved('needs_attention') && after.resolved && !after.needs_attention) out.push({ text: 'Marked as actioned', icon: 'check' });
  else if (moved('resolved')) out.push({ text: after.resolved ? 'Conversation resolved' : 'Conversation reopened', icon: 'check' });
  else if (moved('following')) out.push({ text: after.following ? 'Following the conversation' : 'Stopped following the conversation', icon: 'eye' });
  if (moved('urgency')) out.push({ text: `Marked ${after.urgency === 'urgent' ? 'urgent' : after.urgency}`, icon: 'eye' });
  return out;
}

function fromTrail(row) {
  const a = row.after || {};
  switch (row.action) {
    case 'update': return changesInWords(row.before || {}, a);
    case 'note': return [{ text: 'Note added', detail: a.text, icon: 'edit' }];
    case 'ai-call': return [{ text: `AI call to ${a.who || 'them'}`, href: a.call_id ? `#/calls/${encodeURIComponent(a.call_id)}` : null, icon: 'phone' }];
    case 'direct-call': return [{ text: `You called ${a.who || 'them'}`, href: a.call_id ? `#/calls/${encodeURIComponent(a.call_id)}` : null, icon: 'phone' }];
    case 'made': return [{ text: `${cap(a.kind || 'record')} made`, detail: a.name, href: a.path, icon: 'add' }];
    case 'read-file': return [{ text: 'File read with AI', detail: a.filename, icon: 'ai' }];
    case 'extract-statement': return [{ text: 'Rent statement read into Finance', icon: 'ai' }];
    default: return [];
  }
}

/** @returns {Promise<Array<{ key: string, at: string, by?: string, text: string, detail?: string, href?: string|null, state?: string, icon: string }>>} oldest first */
export async function stepsTaken(db, type, id) {
  const kind = Object.hasOwn(KINDS, type) ? KINDS[type] : null;
  if (!kind) throw badRequest('Steps are kept for emails and calls.');
  const ids = type === 'email' ? [...new Set([id, ...(await emailTimeline(db, id)).map((m) => m.id).filter(Boolean)])] : [id];
  const made = type === 'email'
    ? db.query('SELECT record_type, record_id, created_at AS at FROM record_emails WHERE email_id = ANY($1)', [ids]) : { rows: [] };
  const [trail, recipes, runs, tasks, links, drafts, events, invoices] = await Promise.all([
    db.query('SELECT id, at, actor, action, before, after FROM audit_log WHERE record_type = ANY($1) AND record_id = ANY($2) ORDER BY id DESC LIMIT 300', [kind.trail, ids]),
    db.query('SELECT id, name, is_one_shot, created_at AS at, created_by AS actor FROM recipes WHERE attached_record_type = ANY($1) AND attached_record_id = ANY($2) LIMIT 100', [kind.trail, ids]),
    db.query(`SELECT r.id, r.started_at AS at, r.created_by AS actor, r.status, r.recipe_id, coalesce(r.one_shot, c.is_one_shot) AS one_shot, coalesce(v.snapshot->>'name', c.name) AS name
      FROM recipe_runs r LEFT JOIN recipes c ON c.id = r.recipe_id LEFT JOIN recipe_versions v ON v.recipe_id = r.recipe_id AND v.version = r.recipe_version
      WHERE r.record_type = ANY($1) AND r.record_id = ANY($2) AND NOT r.dry_run ORDER BY r.started_at DESC LIMIT 100`, [kind.trail, ids]),
    db.query("SELECT id, name, project_id, created_at AS at, done_at FROM tasks WHERE data->>$1::text = ANY($2) LIMIT 100", [`${type}Id`, ids]),
    made,
    type === 'email' ? db.query(`SELECT a.id, a.at, a.actor, a.action, a.after FROM audit_log a JOIN email_drafts d ON d.id = a.record_id
      WHERE a.record_type = 'email_drafts' AND a.action IN ('draft', 'archive', 'restore') AND d.email_id = ANY($1) ORDER BY a.id DESC LIMIT 100`, [ids]) : { rows: [] },
    type === 'call' ? db.query(`SELECT id, at, actor, type, detail FROM recipe_audit_events
      WHERE type IN ('call.callback_placed', 'call.forwarded', 'call.archived') AND detail->>'callId' = ANY($1) ORDER BY at DESC LIMIT 100`, [ids]) : { rows: [] },
    type === 'email' ? db.query("SELECT id, at, actor, after FROM audit_log WHERE record_type = 'invoices' AND action = 'extract-invoice' AND after->>'email_id' = ANY($1) ORDER BY id DESC LIMIT 50", [ids]) : { rows: [] },
  ]);

  const steps = trail.rows.flatMap((row) => fromTrail(row).map((s, i) => ({ key: `trail-${row.id}-${i}`, at: row.at, by: row.actor, ...s })));
  // A one-shot is set up and then runs. Once it has run, the run says it all.
  const ran = new Set(runs.rows.map((r) => r.recipe_id));
  for (const r of recipes.rows) {
    if (!ran.has(r.id)) steps.push({ key: `recipe-${r.id}`, at: r.at, by: r.actor, text: `${r.is_one_shot ? 'One-shot' : 'Recipe'} attached`, detail: r.name, state: 'Not started', href: `#/recipes/${encodeURIComponent(r.id)}`, icon: 'play' });
  }
  for (const r of runs.rows) {
    steps.push({ key: `run-${r.id}`, at: r.at, by: r.actor, text: r.one_shot ? 'Put in a one-shot' : 'Put in a recipe', detail: r.name, state: RUN_STATE[r.status] || r.status, href: `#/recipes/runs/${encodeURIComponent(r.id)}`, icon: 'play' });
  }
  const linked = new Set();
  for (const l of links.rows) {
    const row = await getRecord(db, l.record_type, l.record_id, { access: FULL_ACCESS }).catch((e) => { if ((e.status || e.statusCode) === 404) return null; throw e; });
    if (!row) continue;
    linked.add(`${l.record_type}/${l.record_id}`);
    const said = describeRecord(l.record_type, row);
    steps.push({ key: `made-${l.record_type}-${l.record_id}`, at: l.at, text: `${row.event_type === 'event' ? 'Event' : cap(said.kind)} made`, detail: said.label, href: row.deleted_at || row.archived_at ? null : said.path, icon: 'add' });
  }
  for (const t of tasks.rows) {
    if (!linked.has(`tasks/${t.id}`)) steps.push({ key: `task-${t.id}`, at: t.at, text: 'Task made', detail: t.name, state: t.done_at ? 'Done' : 'To do', href: describeRecord('tasks', t).path, icon: 'add' });
  }
  for (const d of drafts.rows) {
    steps.push({ key: `draft-${d.id}`, at: d.at, by: d.actor, text: { draft: 'Reply drafted', archive: 'Draft reply archived', restore: 'Draft reply put back' }[d.action], icon: 'edit' });
  }
  for (const v of invoices.rows) steps.push({ key: `invoice-${v.id}`, at: v.at, by: v.actor, text: 'Invoice saved', detail: v.after?.supplier, icon: 'add' });
  for (const e of events.rows) {
    steps.push({ key: `event-${e.id}`, at: e.at, by: e.actor, icon: e.type === 'call.archived' ? 'archive' : e.type === 'call.forwarded' ? 'mail' : 'phone',
      text: { 'call.callback_placed': 'AI call back placed', 'call.forwarded': 'Summary sent by email', 'call.archived': 'Archived' }[e.type], detail: e.type === 'call.forwarded' ? e.detail?.to : undefined });
  }
  return steps.sort((a, b) => new Date(a.at) - new Date(b.at) || a.key.localeCompare(b.key));
}
