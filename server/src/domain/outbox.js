// The outbox: emails the owner approved, until something reports them sent (F-378). NectarOS holds no
// mail password (DECISIONS #26), so an approved email only goes when n8n or Hermes collects it. If
// neither does, this is what notices and says so.
import { audit } from './audit.js';
import { emailAccounts, emailSettings, sendingAddresses } from './email.js';
import { badRequest, conflict, notFound } from './errors.js';

// Hermes looks every 15 minutes or so, so one of its emails is only late once it has missed two turns.
const LATE_MINUTES = { n8n: 15, Hermes: 35 };
// An email approved long ago isn't sent out of the blue the day a sender is finally connected.
const FRESH_HOURS = 24;
const EMAIL = "kind = 'email' AND payload->>'action' = 'send_email'";
const SINCE = 'coalesce(queued_at, decided_at)';
const lower = (s) => String(s || '').trim().toLowerCase();

/**
 * Hands approved emails to n8n, each once only. `mailbox` limits it to one account, for a workflow per
 * mailbox; emails with no account chosen go with the first account in Settings.
 */
export async function claimOutbox(db, { mailbox = null, by = 'n8n' } = {}) {
  const settings = await emailSettings(db);
  if ((settings.sendVia || 'hermes') !== 'n8n') throw conflict('Settings › Email says Hermes sends approved emails. Choose n8n there first.');
  const accounts = sendingAddresses(settings).map(lower);
  // A recipe names an account by its label in Settings (Personal, Work), not by its address.
  const labelled = new Map(emailAccounts(settings).filter((a) => a.label).map((a) => [lower(a.label), lower(a.address)]));
  const fallback = accounts[0] || null;
  const wanted = lower(mailbox) || null;
  // Gmail sends name+tag@ from the name@ account, so that account's workflow collects those too.
  const untagged = (address) => address.replace(/\+[^@]*@/, '@');
  const rows = await db.transaction(async (tx) => {
    const waiting = (await tx.query(
      `SELECT * FROM approvals WHERE ${EMAIL} AND status = 'approved' AND claimed_at IS NULL AND ${SINCE} > now() - make_interval(hours => $1)
        ORDER BY ${SINCE} LIMIT 50 FOR UPDATE`, [FRESH_HOURS],
    )).rows.map((a) => {
      const from = [a.payload.mailbox, a.payload.account].map(lower).map((x) => labelled.get(x) || x).find((x) => x.includes('@')) || fallback;
      return { ...a, from };
    }).filter((a) => a.from && (!wanted || a.from === wanted || untagged(a.from) === wanted) && [].concat(a.payload.to || []).length).slice(0, 10);
    // The executor changes with it, so Hermes no longer sees an email n8n has taken.
    if (waiting.length) await tx.query('UPDATE approvals SET claimed_at = now(), claimed_by = $2, executor = $2, updated_at = now() WHERE id = ANY($1)', [waiting.map((a) => a.id), by]);
    return waiting;
  });
  for (const a of rows) await audit(db, { actor: by, action: 'collect', recordType: 'approvals', recordId: a.id, after: { from: a.from } });
  return {
    emails: rows.map((a) => ({
      approval_id: a.id, from: a.from, to: [].concat(a.payload.to).join(', '), subject: String(a.payload.subject || '').replace(/[\r\n]+/g, ' '), body: String(a.payload.body || ''),
      ...(a.payload.inReplyTo ? { inReplyTo: a.payload.inReplyTo } : {}),
    })),
  };
}

const minutesSince = (ts, now) => (ts ? (now - new Date(ts).getTime()) / 60000 : 0);

/** Where one approved email has got to: { late, why }. */
export function deliveryOf(a, { now = Date.now(), sender = 'Hermes' } = {}) {
  if (a.status !== 'approved') return { late: false, why: null };
  if (a.claimed_at) {
    const late = minutesSince(a.claimed_at, now) > LATE_MINUTES.n8n;
    return { late, why: late ? 'n8n collected this but never said it was sent. Check your Sent folder before trying again.' : null };
  }
  const late = minutesSince(a.queued_at || a.decided_at, now) > LATE_MINUTES[sender];
  return { late, why: late ? `Approved, but ${sender} has not collected it, so it has not been sent.` : null };
}

export const senderName = (settings) => (settings?.sendVia === 'n8n' ? 'n8n' : 'Hermes');

/** Approved emails nobody has reported sent, newest first, and when one last was. */
export async function outbox(db, { now = Date.now() } = {}) {
  const sender = senderName(await emailSettings(db));
  const rows = (await db.query(
    `SELECT id, title, status, payload, record_type, record_id, entity_id, decided_at, queued_at, claimed_at, created_at, updated_at
       FROM approvals WHERE ${EMAIL} AND status = 'approved' ORDER BY ${SINCE} DESC LIMIT 100`,
  )).rows;
  const last = (await db.query(`SELECT max(executed_at) AS at FROM approvals WHERE ${EMAIL} AND status = 'done'`)).rows[0].at;
  return {
    sender, last_sent_at: last,
    waiting: rows.map((a) => ({
      id: a.id, to: [].concat(a.payload.to || []), subject: a.payload.subject || '', from: a.payload.mailbox || null,
      approved_at: a.decided_at, created_at: a.created_at, updated_at: a.updated_at, record_type: a.record_type, record_id: a.record_id, entity_id: a.entity_id,
      ...deliveryOf(a, { now, sender }),
    })),
  };
}

/** The owner asks for an email to go again: it is offered to the sender as if just approved. */
export async function requeue(db, id, { actor }) {
  const a = (await db.query(`SELECT * FROM approvals WHERE id = $1 AND ${EMAIL}`, [id])).rows[0];
  if (!a) throw notFound('Email not found');
  if (!['approved', 'failed'].includes(a.status)) throw badRequest(`This email is ${a.status === 'done' ? 'already sent' : a.status}`);
  const settings = await emailSettings(db);
  const row = (await db.query(
    `UPDATE approvals SET status = 'approved', queued_at = now(), claimed_at = NULL, claimed_by = NULL, executed_at = NULL, result = NULL, executor = $2, updated_at = now()
      WHERE id = $1 AND status = $3 RETURNING *`, [id, settings.sendVia || 'hermes', a.status],
  )).rows[0];
  if (!row) throw conflict('It changed just now. Look again.');
  await audit(db, { actor, action: 'send-again', recordType: 'approvals', recordId: id, before: a, after: row });
  return row;
}
