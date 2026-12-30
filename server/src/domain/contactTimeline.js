// Everything that has happened with one contact, newest first (F-417 to F-420): logged notes, emails
// with the owner's replies beneath, calls, tasks, events, files, statements, invoices and recipe runs.
//
// Emails, calls, events, money and runs are the owner's. Other people see logged notes, the tasks in
// projects they may read, and the contact's files, exactly as they would on each record's own page.
import { can } from './areaRules.js';
import { audit } from './audit.js';
import { requireOwner, scopeCondition } from './access.js';
import { recordActivity, recordCalls } from './activity.js';
import { addressesIn } from './emails.js';
import { badRequest, notFound } from './errors.js';
import { getRecord } from './records.js';
import { rememberRemoved } from './removedImports.js';
import { RESOURCES } from './resources.js';

const CAP = 500; // of each kind, newest first
const ukDay = (v) => new Date(v).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const time = (v) => (v ? Date.parse(v) || 0 : 0);
const iso = (v) => new Date(v).toISOString();
const clip = (v, n) => (v && v.length > n ? `${v.slice(0, n - 1)}…` : v || '');
const words = (v) => String(v || '').replaceAll('_', ' ');
const enc = encodeURIComponent;

const threadOf = (e) => (e.thread_ref?.trim() ? `${String(e.mailbox || '').toLowerCase()}|${e.thread_ref}` : null);

/** Emails as cards: each one received, with what was sent back beneath it, oldest reply first. */
export function threadEmails(emails, drafts = []) {
  const seen = new Set();
  // The same message can be read from two inboxes.
  const mail = [...emails].sort((a, b) => time(a.received_at) - time(b.received_at) || (a.id < b.id ? -1 : 1))
    .filter((e) => !e.message_id || (!seen.has(e.message_id) && seen.add(e.message_id)));
  const answers = new Map(drafts.filter((d) => d.sent_email_id).map((d) => [d.sent_email_id, d.email_id]));
  const cards = new Map();
  const latest = new Map(); // thread -> its newest card so far
  const add = (e) => { const card = { ...e, replies: [] }; cards.set(e.id, card); if (threadOf(e)) latest.set(threadOf(e), card); };
  for (const e of mail) {
    const parent = e.direction === 'out' && (cards.get(answers.get(e.id)) || latest.get(threadOf(e)));
    if (parent) parent.replies.push(e); else add(e);
  }
  for (const d of drafts) {
    if (d.sent_email_id || !['queued', 'sent'].includes(d.status)) continue;
    cards.get(d.email_id)?.replies.push({ id: null, draft_id: d.id, direction: 'out', subject: d.subject, body_text: d.body, received_at: d.updated_at, queued: d.status === 'queued', from_address: d.from_mailbox });
  }
  return [...cards.values()];
}

async function emailItems(db, contact) {
  const addresses = addressesIn(contact.email);
  const { rows } = await db.query(
    `SELECT id, message_id, thread_ref, mailbox, direction, from_name, from_address, to_addresses, subject, received_at, body_text, status
       FROM emails WHERE contact_id = $1
         OR lower(from_address) = ANY($2::text[])
         OR (direction = 'out' AND EXISTS (SELECT 1 FROM unnest(to_addresses) a WHERE lower(a) = ANY($2::text[])))
      ORDER BY received_at DESC LIMIT ${CAP}`, [contact.id, addresses]);
  const ids = rows.map((e) => e.id);
  const [drafts, files] = await Promise.all([
    db.query('SELECT id, email_id, sent_email_id, status, subject, body, updated_at, from_mailbox FROM email_drafts WHERE email_id = ANY($1)', [ids]),
    db.query('SELECT id, email_id, filename, mime, storage, link_url, drive_file_id FROM attachments WHERE email_id = ANY($1) ORDER BY created_at, id', [ids]),
  ]);
  const filesOf = (id) => files.rows.filter((f) => f.email_id === id);
  return {
    // Every address and copy of these messages, so the notes logged for them aren't shown twice.
    messages: new Set(rows.map((e) => e.message_id)),
    ids: new Set(ids),
    items: threadEmails(rows, drafts.rows).map((e) => ({
      kind: 'email', id: e.id, at: [e, ...e.replies].reduce((t, x) => (time(x.received_at) > time(t) ? x.received_at : t), e.received_at),
      own_at: iso(e.received_at),
      title: e.subject || '(no subject)', by: e.direction === 'out' ? 'You' : e.from_name || e.from_address,
      direction: e.direction, text: clip(e.body_text, 4000), href: `#/email/${enc(e.id)}`, files: filesOf(e.id),
      replies: e.replies.sort((a, b) => time(a.received_at) - time(b.received_at)).map((r) => ({
        id: r.id || r.draft_id, at: iso(r.received_at), subject: r.subject, text: clip(r.body_text, 4000), queued: !!r.queued,
        href: r.id ? `#/email/${enc(r.id)}` : null, files: r.id ? filesOf(r.id) : [],
      })),
      remove: e.replies.some((r) => r.queued) ? null : `/api/email/${enc(e.id)}?replies=true`,
      keep: e.replies.some((r) => r.queued) ? 'A reply is waiting to be sent' : null,
    })),
  };
}

const callText = (c) => [c.summary, ...(Array.isArray(c.action_items) ? c.action_items : []).map((a) => `• ${typeof a === 'string' ? a : a?.title || a?.text || a?.name || ''}`)].filter((x) => x && x !== '• ').join('\n');

/**
 * kind, from and to (YYYY-MM-DD, UK days, both included) narrow it down (F-450); kinds lists what there is to pick from.
 * @returns {Promise<{ items: object[], total: number, kinds: string[] }>}
 */
export async function contactTimeline(db, id, { access, limit = 30, kind = null, from = null, to = null } = {}) {
  const contact = await getRecord(db, 'contacts', id, { access });
  const size = Math.min(Math.max(Number.parseInt(limit, 10) || 30, 1), 2000);
  const owner = access.isOwner;
  const none = { rows: [] };
  const params = [id];
  const allowed = scopeCondition(RESOURCES.tasks, access, (v) => `$${params.push(v)}`);

  const [mail, logged, tasks, files, calls, events, runs, invoices, sales, statements, history, hidden] = await Promise.all([
    owner && can(access, 'email') ? emailItems(db, contact) : { items: [], messages: new Set(), ids: new Set() },
    db.query(`SELECT * FROM contact_activities WHERE contact_id = $1 ORDER BY happened_at DESC LIMIT ${CAP}`, [id]),
    !can(access, 'work') ? none : db.query(`SELECT id, project_id, name, description, created_at, due_on, done_at FROM tasks WHERE (owner_contact_id = $1 OR data->>'contactId' = $1
        OR id IN (SELECT record_id FROM record_links WHERE contact_id = $1 AND record_type = 'task')
        ${owner ? "OR id IN (SELECT r.record_id FROM record_emails r JOIN emails e ON e.id = r.email_id WHERE r.record_type = 'tasks' AND e.contact_id = $1)" : ''})
        ${allowed ? `AND ${allowed}` : ''} ORDER BY created_at DESC LIMIT ${CAP}`, params),
    db.query(`SELECT id, filename, mime, storage, link_url, drive_file_id, email_id, created_at FROM attachments WHERE record_type = 'contact' AND record_id = $1 ORDER BY created_at DESC LIMIT ${CAP}`, [id]),
    owner && can(access, 'calls') ? recordCalls(db, 'contact', id, CAP) : [],
    owner && can(access, 'calendar') ? db.query(`SELECT id, title, address, notes, scheduled_for, status, event_type FROM viewings WHERE contact_id = $1 ORDER BY scheduled_for DESC LIMIT ${CAP}`, [id]) : none,
    owner && can(access, 'recipes') ? db.query(`SELECT r.id, r.started_at, r.status, r.one_shot, v.snapshot->>'name' AS name FROM recipe_runs r
        LEFT JOIN recipe_versions v ON v.recipe_id = r.recipe_id AND v.version = r.recipe_version
        WHERE NOT r.dry_run AND ((r.record_type = 'contact' AND r.record_id = $1) OR r.inputs->>'contactId' = $1) ORDER BY r.started_at DESC LIMIT ${CAP}`, [id]) : none,
    owner && can(access, 'finance') ? db.query(`SELECT id, reference, dated_on, status, total_value FROM invoices i WHERE contact_id = $1 AND NOT EXISTS (SELECT 1 FROM sales_invoices s WHERE s.freeagent_invoice_id = i.id) ORDER BY dated_on DESC LIMIT ${CAP}`, [id]) : none,
    owner && can(access, 'finance') ? db.query(`SELECT id, number, dated_on, status, total FROM sales_invoices WHERE contact_id = $1 AND status <> 'draft' ORDER BY dated_on DESC LIMIT ${CAP}`, [id]) : none,
    owner && can(access, 'finance') ? db.query(`SELECT id, filename, period_start, period_end, status, created_at FROM statements WHERE agent_contact_id = $1 ORDER BY created_at DESC LIMIT ${CAP}`, [id]) : none,
    owner && !access.manager ? recordActivity(db, { type: 'contact', id, limit: 100 }) : [],
    db.query('SELECT item_key FROM timeline_hidden WHERE contact_id = $1', [id]),
  ]);

  const day = (d) => `${typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10)}T12:00:00.000Z`;
  const items = [
    ...mail.items,
    // A call or email logged by the import has its own card already.
    ...logged.rows.filter((a) => !(a.external_ref && mail.messages.has(a.external_ref))).map((a) => ({
      kind: a.kind, id: a.id, record: 'activity', at: a.happened_at, direction: a.direction,
      title: `${a.kind[0].toUpperCase()}${a.kind.slice(1)}${a.direction === 'in' ? ', from them' : a.direction === 'out' ? ', by you' : ''}`,
      text: a.summary, remove: `/api/contact-activities/${enc(a.id)}`,
    })),
    ...calls.map((c) => ({
      kind: 'call', id: c.id, at: c.at, direction: c.direction === 'inbound' ? 'in' : 'out',
      title: c.direction === 'inbound' ? 'Incoming call' : 'Outgoing call', state: c.status === 'completed' ? null : words(c.status),
      recorded: Boolean(c.recorded),
      text: callText(c), href: `#/calls/${enc(c.id)}`,
      ...(c.status === 'queued' ? { keep: 'The call has not finished' } : { remove: `/api/calls/${enc(c.id)}` }),
    })),
    ...tasks.rows.map((t) => ({
      kind: 'task', id: t.id, at: t.created_at, title: t.name, text: clip(t.description, 2000), state: t.done_at ? 'done' : null, due_on: t.due_on,
      href: `#/tasks/${enc(t.project_id)}/${enc(t.id)}`, remove: `/api/tasks/${enc(t.id)}`,
    })),
    ...files.rows.filter((f) => !mail.ids.has(f.email_id)).map((f) => ({
      kind: 'file', id: f.id, at: f.created_at, title: f.filename, file: f, remove: `/api/attachments/file/${enc(f.id)}`,
    })),
    ...events.rows.map((v) => ({
      kind: 'event', id: v.id, at: v.scheduled_for, title: v.title, text: [v.address, v.notes].filter(Boolean).join('\n'), state: v.status === 'scheduled' ? null : v.status,
      href: `#/viewings/${enc(v.id)}`, remove: `/api/viewings/${enc(v.id)}`,
    })),
    ...runs.rows.map((r) => ({
      kind: 'recipe', id: r.id, at: r.started_at, title: r.name || (r.one_shot ? 'One shot' : 'Recipe run'), state: words(r.status),
      href: `#/recipes/runs/${enc(r.id)}`,
    })),
    ...sales.rows.map((v) => ({
      kind: 'invoice', id: v.id, at: day(v.dated_on), title: `Invoice ${v.number}`, state: v.status === 'issued' ? 'owed' : v.status, amount: v.total,
      href: `#/invoice/${enc(v.id)}`, keep: 'Invoices are kept in Finance',
    })),
    ...invoices.rows.map((v) => ({
      kind: 'invoice', id: v.id, at: day(v.dated_on), title: `Invoice ${v.reference || ''}`.trim(), state: words(v.status).toLowerCase() || null, amount: v.total_value,
      href: '#/finance/invoices', keep: 'Invoices are kept in FreeAgent',
    })),
    ...statements.rows.map((s) => ({
      kind: 'statement', id: s.id, at: s.created_at, title: s.filename || 'Letting agent statement', state: s.status,
      href: `#/statement/${enc(s.id)}`, keep: 'Remove it from Statements',
    })),
    ...history.filter((h) => h.text && ['note', 'recipe note'].includes(h.kind)).map((h) => ({
      kind: 'note', id: `${iso(h.at)}`, record: 'history', at: h.at, title: h.kind === 'note' ? 'Note' : 'Recipe note', by: h.actor, text: h.text,
      href: h.run_id ? `#/recipes/runs/${enc(h.run_id)}` : null, keep: 'Part of the change history',
    })),
  ];
  const away = new Set(hidden.rows.map((r) => r.item_key));
  const out = items.map((i) => ({ ...i, at: iso(i.at), key: `${i.record || i.kind}:${i.id}` }))
    .map((i) => ({ ...i, hidden: away.has(i.key) }))
    .sort((a, b) => time(b.at) - time(a.at) || (a.key < b.key ? 1 : -1));
  const kinds = [...new Set(out.map((i) => i.kind))].sort();
  const shown = out.filter((i) => (!kind || i.kind === kind) && (!from || ukDay(i.at) >= from) && (!to || ukDay(i.at) <= to));
  return { items: shown.slice(0, size), total: shown.length, kinds };
}

/** Puts one card away on this contact's timeline, or shows it again. The record itself is untouched. */
export async function hideOnTimeline(db, id, key, hidden, { access }) {
  await getRecord(db, 'contacts', id, { access });
  if (!access.isOwner && !access.write.size) requireOwner(access);
  if (typeof key !== 'string' || !/^[a-z]+:.{1,200}$/.test(key)) throw badRequest('Choose something on the timeline.');
  if (hidden) await db.query('INSERT INTO timeline_hidden (contact_id, item_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, key]);
  else await db.query('DELETE FROM timeline_hidden WHERE contact_id = $1 AND item_key = $2', [id, key]);
  return { key, hidden: !!hidden };
}

/** Deletes an email for good, with the replies beneath it if asked. Files already filed on a record stay there. */
export async function removeEmail(db, id, { replies = false, access }) {
  requireOwner(access);
  const email = (await db.query('SELECT * FROM emails WHERE id = $1', [id])).rows[0];
  if (!email) throw notFound('Email not found');
  const gone = [email];
  if (replies && email.direction === 'in') {
    const related = (await db.query(
      `SELECT * FROM emails WHERE id = $1 OR (thread_ref = $2 AND lower(mailbox) IS NOT DISTINCT FROM lower($3::text))
         OR id IN (SELECT sent_email_id FROM email_drafts WHERE email_id = $1)`, [id, email.thread_ref, email.mailbox])).rows;
    const drafts = (await db.query('SELECT * FROM email_drafts WHERE email_id = ANY($1)', [related.map((e) => e.id)])).rows;
    const card = threadEmails(related, drafts).find((c) => c.id === id);
    const under = new Set((card?.replies || []).map((r) => r.id));
    gone.push(...related.filter((e) => under.has(e.id)));
  }
  const ids = gone.map((e) => e.id);
  if ((await db.query("SELECT 1 FROM email_drafts WHERE email_id = ANY($1) AND status = 'queued'", [ids])).rows.length)
    throw badRequest('A reply to this email is waiting to be sent. Stop it first.');
  // The same message read from a second inbox goes too, or it would take this one's place.
  const copies = (await db.query('SELECT * FROM emails WHERE message_id = ANY($1) AND NOT id = ANY($2)', [gone.map((e) => e.message_id), ids])).rows;
  for (const e of [...gone, ...copies]) {
    await rememberRemoved(db, 'email', e.message_id);
    await db.query('DELETE FROM contact_activities WHERE external_ref = $1', [e.message_id]);
    await db.query('DELETE FROM emails WHERE id = $1', [e.id]);
    // What was in the message is not copied into the history: it was removed on purpose.
    await audit(db, { actor: access.actor, action: 'delete', recordType: 'emails', recordId: e.id, before: { subject: e.subject, received_at: e.received_at, direction: e.direction } });
  }
  return { removed: gone.length };
}

/** Deletes a call, its transcript and recording link for good. */
export async function removeCall(db, id, { access }) {
  requireOwner(access);
  const call = (await db.query('SELECT id, provider, provider_call_id, status, direction, started_at FROM call_records WHERE id = $1', [id])).rows[0];
  if (!call) throw notFound('Call not found');
  if (call.status === 'queued') throw badRequest('This call has not finished yet.');
  await rememberRemoved(db, 'call', `${call.provider}:${call.provider_call_id}`);
  await db.query('DELETE FROM call_records WHERE id = $1', [id]);
  await audit(db, { actor: access.actor, action: 'delete', recordType: 'calls', recordId: id, before: { direction: call.direction, started_at: call.started_at, status: call.status } });
  return { removed: 1 };
}
