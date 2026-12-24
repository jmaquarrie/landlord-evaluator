// A short code at the end of every email sent from NectarOS, so a reply that quotes it is always
// imported, even when the mail program lost the thread or the answer comes from someone else.
// It is worked out from the approval's private id, so nothing extra is stored and nobody can make one up.
import { createHash } from 'node:crypto';

const CODE = /\bNOS-([0-9A-F]{10})\b/gi;

export const replyCode = (approvalId) => `NOS-${createHash('md5').update(String(approvalId)).digest('hex').slice(0, 10).toUpperCase()}`;

/** The email's text and HTML copy with the code on its own last line, unless Settings › Email turns it off. */
export function withReplyCode(settings, approvalId, { body, html }) {
  if (settings?.replyCode === false) return { body, ...(html ? { html } : {}) };
  const line = `Ref: ${replyCode(approvalId)}`;
  return {
    body: `${String(body || '').trimEnd()}\n\n${line}`,
    ...(html ? { html: `${html}\n<div style="margin-top:12px;font-size:11px;color:#888888">${line}</div>` } : {}),
  };
}

/** The sent email a reply's code belongs to: { thread, property }, or null when it holds no real code. */
export async function codedReply(db, text, mailbox) {
  const codes = [...new Set([...String(text || '').matchAll(CODE)].map((m) => m[1].toLowerCase()))].slice(0, 20);
  if (!codes.length) return null;
  const found = (await db.query(
    `SELECT id, result, substr(md5(id), 1, 10) AS code FROM approvals
      WHERE kind = 'email' AND payload->>'action' = 'send_email' AND status IN ('approved', 'done', 'failed')
        AND substr(md5(id), 1, 10) = ANY($1::text[])`, [codes],
  )).rows.sort((a, b) => codes.indexOf(a.code) - codes.indexOf(b.code)); // the newest message is quoted first
  if (!found.length) return null;
  const [a] = found;
  const ids = [a.result?.rfcMessageId, a.result?.messageId, `delivery-${a.id}`].filter(Boolean);
  const sent = (await db.query(
    `SELECT thread_ref, property_id, lower(mailbox) AS mailbox FROM emails WHERE direction = 'out' AND message_id = ANY($1::text[])
      ORDER BY received_at DESC LIMIT 1`, [ids],
  )).rows[0];
  // Threads belong to one mailbox: an answer that arrives in another keeps its own.
  const sameBox = sent?.mailbox && sent.mailbox === String(mailbox || '').toLowerCase();
  return { thread: sameBox ? sent.thread_ref : null, property: sent?.property_id || null, code: true };
}
