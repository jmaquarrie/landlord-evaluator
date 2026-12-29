// The outbox: emails the owner approved, until something reports them sent (F-378). NectarOS holds no
// mail password (DECISIONS #26), so an approved email only goes when n8n or Hermes collects it. If
// neither does, this is what notices and says so.
import { htmlEmail } from '../../../src/lib/emailSignature.js';
import { audit } from './audit.js';
import { emailSettings, senderFor } from './email.js';
import { filesToSend } from './filesToSend.js';
import { complete } from './approvals.js';
import { releasedOnly } from './sendGate.js';
import { withReplyCode } from './replyCode.js';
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
 * mailbox; emails with no account chosen go with the first account in Settings. `files` says the workflow can
 * attach files. An older one can't, and would send the email without, so it isn't given those.
 */
export async function claimOutbox(db, { mailbox = null, by = 'n8n', files = false, storage = null } = {}) {
  const settings = await emailSettings(db);
  if ((settings.sendVia || 'hermes') !== 'n8n') throw conflict('Settings › Email says Hermes sends approved emails. Choose n8n there first.');
  const wanted = lower(mailbox) || null;
  // Gmail sends name+tag@ from the name@ account, so that account's workflow collects those too.
  const untagged = (address) => address.replace(/\+[^@]*@/, '@');
  const rows = await db.transaction(async (tx) => {
    const waiting = (await releasedOnly(tx, (await tx.query(
      `SELECT * FROM approvals WHERE ${EMAIL} AND status = 'approved' AND claimed_at IS NULL AND ${SINCE} > now() - make_interval(hours => $1)
        ORDER BY ${SINCE} LIMIT 50 FOR UPDATE`, [FRESH_HOURS],
    )).rows, { actor: by })).map((a) => ({ ...a, from: senderFor(settings, a.payload.mailbox, a.payload.account) })).filter((a) => a.from && (!wanted || a.from === wanted || untagged(a.from) === wanted) && [].concat(a.payload.to || []).length && (files || !a.file_ids.length)).slice(0, 10);
    // The executor changes with it, so Hermes no longer sees an email n8n has taken.
    if (waiting.length) await tx.query('UPDATE approvals SET claimed_at = now(), claimed_by = $2, executor = $2, updated_at = now() WHERE id = ANY($1)', [waiting.map((a) => a.id), by]);
    return waiting;
  });
  for (const a of rows) await audit(db, { actor: by, action: 'collect', recordType: 'approvals', recordId: a.id, after: { from: a.from } });
  // An account's HTML signature goes in an HTML copy of the email, beside the plain text (F-402).
  const signatures = new Map(settings.accounts.filter((a) => a.signatureHtml).map((a) => [a.address, a.signatureHtml]));
  const attached = new Map();
  for (const a of rows.filter((r) => r.file_ids.length)) {
    try { attached.set(a.id, await filesToSend(db, storage, a.file_ids)); } catch (err) {
      await complete(db, a.id, { ok: false, result: { error: `Not sent, because its file could not be read. ${err.message}` } }, { actor: by });
    }
  }
  return {
    emails: rows.filter((a) => !a.file_ids.length || attached.has(a.id)).map((a) => ({
      approval_id: a.id, from: a.from, to: [].concat(a.payload.to).join(', '), subject: String(a.payload.subject || '').replace(/[\r\n]+/g, ' '),
      ...withReplyCode(settings, a.id, { body: String(a.payload.body || ''), html: signatures.has(a.from) ? htmlEmail(a.payload.body, signatures.get(a.from), settings.signature) : null }),
      ...(a.payload.inReplyTo ? { inReplyTo: a.payload.inReplyTo } : {}),
      ...(attached.has(a.id) ? { attachments: attached.get(a.id).map((f) => ({ filename: f.filename, mime: f.mime, data: f.data.toString('base64') })) } : {}),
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
  if (late && a.file_ids?.length) return { late, why: sender === 'n8n' ? 'This email has a file with it, and your n8n sending workflow is too old to attach one. Download it again from Settings › Email and import it.' : `${sender} can’t send files. Choose n8n or Google Direct in Settings › Email.` };
  return { late, why: late ? `Approved, but ${sender} has not collected it, so it has not been sent.` : null };
}

export const senderName = (settings) => (settings?.sendVia === 'n8n' ? 'n8n' : 'Hermes');

/** Approved emails nobody has reported sent, newest first, and when one last was. */
export async function outbox(db, { now = Date.now() } = {}) {
  const sender = senderName(await emailSettings(db));
  const rows = (await db.query(
    `SELECT id, title, status, payload, file_ids, record_type, record_id, entity_id, decided_at, queued_at, claimed_at, created_at, updated_at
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
