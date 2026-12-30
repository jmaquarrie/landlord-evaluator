import { audit } from './audit.js';
import { newId } from './ids.js';
import { addressesIn } from './emails.js';

export function replyKind(mail) {
  const headers = Object.fromEntries(Object.entries(mail.headers || {}).map(([k,v]) =>
    [k.toLowerCase(),String(v).replace(/^[\w-]+:\s*/,'').trim()]));
  const subject = String(mail.subject || '').trim();
  if (/^(mailer-daemon|postmaster)@/i.test(addressesIn(mail.from)[0]) ||
      /delivery-status/i.test(headers['content-type']) ||
      /^(undeliverable:|delivery status notification|mail delivery (failed|subsystem)|returned mail:)/i.test(subject)) return 'bounce';
  const auto = mail.autoSubmitted || headers['auto-submitted'];
  if ((auto && !/^no\b/i.test(auto)) || headers['x-autoreply'] || headers['x-autorespond'] ||
      /^(bulk|list|junk|auto_reply)$/i.test(headers.precedence) ||
      /^(automatic reply|auto.?reply|out of (the )?office|on annual leave|ooo)\b/i.test(subject)) return 'automatic';
  return null;
}

export async function conversation(db, mail, mailbox, thread) {
  const refs = [mail.inReplyTo,mail.in_reply_to,mail.references].flat()
    .flatMap(v => typeof v === 'string' ? v.match(/<[^<>\s]+>|[^\s,]+/g) || [] : [])
    .filter(v => v.length <= 500);
  if (!thread && !refs.length) return null;
  // Only a scoped thread or RFC ancestry can extend tracking to a new sender.
  const { rows } = await db.query(`SELECT thread_ref,property_id
    FROM emails WHERE following AND NOT resolved AND thread_ref IS NOT NULL
      AND (thread_ref=$1 OR provider_thread=$1 OR message_id=ANY($2::text[]))
      AND (lower(mailbox)=lower($3) OR (mailbox IS NULL AND direction='out' AND $4=ANY(to_addresses)))
    ORDER BY received_at DESC`,[thread,refs,mailbox,addressesIn(mail.from)[0]]);
  if (new Set(rows.map(r=>r.thread_ref)).size !== 1) return null;
  const properties = [...new Set(rows.map(r=>r.property_id).filter(Boolean))];
  return { thread:rows[0].thread_ref, property:properties.length===1 ? properties[0] : null };
}

// Record confirmed deliveries without enabling a general Sent folder read.
export async function recordDelivery(db, receipt, payload, actor) {
  const original = payload.emailId && (await db.query('SELECT * FROM emails WHERE id=$1',[payload.emailId])).rows[0];
  const mailbox = addressesIn(receipt?.mailbox || payload.mailbox || original?.mailbox)[0] || null;
  const message = receipt?.rfcMessageId || receipt?.messageId;
  const property = original?.property_id || (payload.runId &&
    (await db.query('SELECT property_id FROM recipe_runs WHERE id=$1',[payload.runId])).rows[0]?.property_id);
  // Written from a deal, or by a recipe running on one: it shows on the deal's Emails tab.
  const dealId = property ? null : original?.deal_id || payload.dealId || (payload.runId &&
    (await db.query("SELECT d.id FROM recipe_runs r JOIN deals d ON r.record_type='deal' AND d.id=r.record_id WHERE r.id=$1",[payload.runId])).rows[0]?.id) || null;
  // Provider thread IDs are scoped to the sending inbox. Keep the RFC reply header across accounts.
  const switched = mailbox && original?.mailbox && mailbox !== original.mailbox.toLowerCase();
  const thread = (!switched && original?.thread_ref) || receipt?.threadId || payload.threadId || message || original?.message_id;
  const to = addressesIn(payload.to);
  if (!thread || !to.length) return;
  if (original && !switched) {
    await db.query(`UPDATE emails SET thread_ref=$2,following=true,resolved=false,updated_at=now()
      WHERE id=$1 OR (thread_ref=$2 AND lower(mailbox)=lower($3))`,[original.id,thread,original.mailbox]);
  }
  const id = newId();
  const messageId = message || 'delivery-' + (payload.approvalId || id);
  const result = await db.query(`INSERT INTO emails
    (id,message_id,thread_ref,mailbox,direction,from_address,to_addresses,subject,body_text,property_id,status,following,provider_thread,deal_id,candidate_id)
    VALUES ($1,$2,$3,$4,'out',$5,$6,$7,$8,$9,'read',true,$10,$11,$12)
    ON CONFLICT DO NOTHING RETURNING id`,
    [id,messageId,thread,mailbox,mailbox || 'Hermes',to,
      payload.subject,payload.body,property || null,receipt?.threadId || null,dealId,original?.candidate_id || null]);
  if (result.rows.length) await audit(db,{actor,action:'create',recordType:'emails',recordId:id,after:{direction:'out',following:true}});
  const projectId = payload.projectId || original?.linked_project_id;
  if (projectId) {
    await db.query(`UPDATE emails SET linked_project_id=$1 WHERE direction='out' AND message_id=$2
      AND lower(coalesce(mailbox,''))=lower(coalesce($3::text,'')) AND linked_project_id IS NULL
      AND EXISTS (SELECT 1 FROM projects WHERE id=$1 AND deleted_at IS NULL)`,[projectId,messageId,mailbox]);
  }
  if (result.rows.length) return id;
  // A Sent-folder import can reach the inbox before the provider receipt.
  return (await db.query(`SELECT id FROM emails WHERE direction='out' AND message_id=$1
    AND lower(coalesce(mailbox,''))=lower(coalesce($2::text,''))`,[messageId,mailbox])).rows[0]?.id;
}

// Follow explicit reply links in either direction. Expand a mailbox/thread only
// once, even when several drafts were sent from it. UNION breaks reply cycles.
export async function emailTimeline(db, id) {
  const { rows } = await db.query(`
    WITH RECURSIVE roots(id) AS (
      SELECT $1::text
      UNION
      SELECT link.id FROM roots r
      JOIN emails root ON root.id = r.id
      JOIN emails member ON member.id = root.id OR (
        nullif(trim(root.thread_ref),'') IS NOT NULL AND member.thread_ref = root.thread_ref
        AND lower(member.mailbox) IS NOT DISTINCT FROM lower(root.mailbox))
      CROSS JOIN LATERAL (
        SELECT sent_email_id AS id FROM email_drafts WHERE email_id = member.id AND sent_email_id IS NOT NULL
        UNION ALL
        SELECT email_id FROM email_drafts WHERE sent_email_id = member.id
      ) link
      JOIN emails other ON other.id = link.id
      WHERE other.thread_ref IS NULL OR other.thread_ref = ''
        OR other.thread_ref IS DISTINCT FROM root.thread_ref
        OR lower(other.mailbox) IS DISTINCT FROM lower(root.mailbox)
    ), members AS (
      SELECT DISTINCT member.id FROM roots r
      JOIN emails root ON root.id = r.id
      JOIN emails member ON member.id = root.id OR (
        nullif(trim(root.thread_ref),'') IS NOT NULL AND member.thread_ref = root.thread_ref
        AND lower(member.mailbox) IS NOT DISTINCT FROM lower(root.mailbox))
    )
    SELECT e.id, e.direction, e.from_name, e.from_address, e.to_addresses, e.mailbox,
      e.received_at, e.subject, e.body_text, e.status, NULL::text AS draft_status, d.id AS draft_id
    FROM members m JOIN emails e ON e.id=m.id
    LEFT JOIN LATERAL (SELECT id FROM email_drafts WHERE sent_email_id=e.id ORDER BY id LIMIT 1) d ON true
    UNION ALL
    SELECT NULL, 'out', NULL, coalesce(d.from_mailbox,e.mailbox), d.to_addresses, d.from_mailbox,
      d.updated_at, d.subject, d.body, NULL, d.status, d.id
    FROM members m JOIN emails e ON e.id=m.id JOIN email_drafts d ON d.email_id=m.id
    WHERE d.status IN ('queued','sent') AND d.sent_email_id IS NULL
    ORDER BY received_at DESC, id, draft_id`, [id]);
  return rows;
}

/** SQL for which conversation an email is in: its thread in its mailbox, else itself. The same rule as emailTimeline. */
export const threadKeySql = (e) => `CASE WHEN nullif(trim(${e}.thread_ref),'') IS NULL THEN 'one:'||${e}.id ELSE coalesce(lower(${e}.mailbox),'')||' '||${e}.thread_ref END`;

/**
 * Puts emails into their conversations. `ids` come back as lists, one a conversation, in the order each
 * conversation first appears. A reply sent from another of the owner's addresses starts a new thread there,
 * so the draft it came from joins the two.
 */
export async function groupConversations(db, rows) {
  if (!rows.length) return [];
  // Select the key alongside the filtered ids. Avoid sending the entire result back
  // to PostgreSQL as an array just to look up those same messages a second time.
  const { rows: links } = await db.query(
    `SELECT DISTINCT ${threadKeySql('a')} AS a, ${threadKeySql('b')} AS b FROM email_drafts d
      JOIN emails a ON a.id = d.email_id JOIN emails b ON b.id = d.sent_email_id
      WHERE d.sent_email_id IS NOT NULL`);
  const parent = new Map();
  const root = (key) => {
    let at = key;
    while (parent.has(at)) at = parent.get(at);
    while (key !== at) {
      const next = parent.get(key);
      parent.set(key, at);
      key = next;
    }
    return at;
  };
  for (const { a, b } of links) {
    const [x, y] = [root(a), root(b)];
    if (x !== y) parent.set(x, y);
  }
  const groups = new Map();
  for (const { id, thread } of rows) {
    const key = root(thread);
    if (!key) continue;
    if (groups.has(key)) groups.get(key).push(id); else groups.set(key, [id]);
  }
  return [...groups.values()];
}
