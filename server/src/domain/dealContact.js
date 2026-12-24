// What ties an email or a call to a deal (F-503). Some are linked outright. The rest are ones to or from
// the listing's agent that name this home, as an agent usually has several homes on the go at once.
import { badRequest } from './errors.js';

const likeSafe = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The deal's agent, and the words that mean this home. Null when there is no such deal. */
export async function dealContact(db, dealId) {
  const row = (await db.query('SELECT id, data FROM deals WHERE id = $1', [String(dealId)])).rows[0];
  if (!row) return null;
  const d = row.data || {};
  const line = String(d.address || '').split(',')[0].trim();
  const street = line.replace(/^(flat|apartment|unit)\b/i, '');
  const phone = String(d.agentPhone || '').replace(/[^0-9]/g, '').slice(-10);
  return {
    id: row.id,
    email: String(d.agentEmail || '').trim().toLowerCase() || null,
    phone: phone.length === 10 ? phone : null,
    // "Flat 2" on its own would match too much, so a line needs a number and a street.
    mention: /[0-9]/.test(line) && line.length >= 7 && /[a-z]{3}/i.test(street) ? `%${likeSafe(line)}%` : null,
  };
}

/** SQL for "this email is about the deal". `add` takes a value and gives its placeholder. */
export function dealEmailsWhere(deal, add) {
  const id = add(deal.id);
  const linked = (e) => `(${e}.deal_id = ${id} OR EXISTS (SELECT 1 FROM record_emails re WHERE re.record_type = 'deals' AND re.record_id = ${id} AND re.email_id = ${e}.id))`;
  const parts = [linked('e'), `(nullif(trim(e.thread_ref), '') IS NOT NULL AND EXISTS (SELECT 1 FROM emails m WHERE m.thread_ref = e.thread_ref
      AND lower(m.mailbox) IS NOT DISTINCT FROM lower(e.mailbox) AND ${linked('m')}))`];
  if (deal.email && deal.mention) {
    const mail = add(deal.email);
    const words = add(deal.mention);
    parts.push(`((lower(e.from_address) = ${mail} OR EXISTS (SELECT 1 FROM unnest(e.to_addresses) a WHERE lower(a) = ${mail})) AND (e.subject ILIKE ${words} OR e.body_text ILIKE ${words}))`);
  }
  return `(${parts.join(' OR ')})`;
}

/** The same for calls. Practice calls are left out. */
export function dealCallsWhere(deal, add) {
  const id = add(deal.id);
  const parts = [`c.deal_id = ${id}`, `(r.record_type = 'deal' AND r.record_id = ${id})`,
    `EXISTS (SELECT 1 FROM recipe_audit_events a WHERE a.type = 'call.one_shot_placed' AND a.detail->>'dealId' = ${id} AND a.detail->>'callId' = c.id)`];
  if (deal.mention && (deal.phone || deal.email)) {
    const words = add(deal.mention);
    const who = [];
    if (deal.phone) {
      const phone = add(deal.phone);
      for (const col of ['c.from_number', 'c.to_number']) who.push(`right(regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g'), 10) = ${phone}`);
    }
    if (deal.email) who.push(`lower(coalesce(ct.email, '')) = ${add(deal.email)}`);
    parts.push(`((${who.join(' OR ')}) AND (c.summary ILIKE ${words} OR c.transcript::text ILIKE ${words}))`);
  }
  return `(${parts.join(' OR ')}) AND c.provider <> 'mock' AND NOT coalesce(r.dry_run, false)`;
}

/** Someone may write to a deal's listing contact only at the address saved on the deal. */
export async function dealRecipient(db, dealId, to) {
  const deal = await dealContact(db, dealId);
  if (!deal) throw badRequest('That deal is no longer here.');
  if (!deal.email || deal.email !== String(to || '').trim().toLowerCase()) throw badRequest('Save this email address in the deal’s listing contact first.');
  return deal;
}
