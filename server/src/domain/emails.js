// Emails on contact timelines. n8n (or any mail rule) forwards each email it sees to
// POST /api/intake/email; the app finds the contacts it was from or to by address and logs it.
// Emails from no known contact are ignored, so nothing private is stored by accident.
import { newId } from './ids.js';
import { setting } from './settings.js';

const ADDRESS = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
export const addressesIn = (v) => [...new Set((Array.isArray(v) ? v.join(' ') : String(v || '')).match(ADDRESS) || [])].map((a) => a.toLowerCase());

/** Normalize an array or comma-separated string of email tags. */
export function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const out = [];
  for (const item of list) {
    const t = String(item || '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, 40);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 30) break;
  }
  return out;
}

/** Parse structured search tokens (domain:, has:attachment, from:, tag:, status:) out of q. */
export function parseEmailSearchQuery(raw) {
  const result = { domain: null, hasAttachment: null, from: null, tags: [], status: null, text: '' };
  const s = String(raw || '').trim();
  if (!s) return result;
  const rest = [];
  const re = /(domain|has|from|tag|status):(?:"([^"]+)"|(\S+))/gi;
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (m.index > last) rest.push(s.slice(last, m.index));
    const key = m[1].toLowerCase();
    const val = (m[2] ?? m[3] ?? '').trim();
    if (val) {
      if (key === 'domain') result.domain = val.toLowerCase().replace(/^@/, '');
      else if (key === 'has' && /^attachments?$/i.test(val)) result.hasAttachment = true;
      else if (key === 'has' && /^no-?attachments?$/i.test(val)) result.hasAttachment = false;
      else if (key === 'from') result.from = val;
      else if (key === 'tag') result.tags.push(...normalizeTags([val]));
      else if (key === 'status' && ['new', 'read', 'done', 'ignored', 'open', 'later', 'all'].includes(val.toLowerCase()))
        result.status = val.toLowerCase();
    }
    last = m.index + m[0].length;
  }
  if (last < s.length) rest.push(s.slice(last));
  result.tags = [...new Set(result.tags)];
  result.text = rest.join(' ').replace(/\s+/g, ' ').trim();
  return result;
}

/** What the sender wrote: the text without quoted replies and signatures, line by line. */
export function cleanBody(text) {
  const body = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*(on .+ wrote:|-----\s*original message|from:\s|sent from my)/i.test(line)) break;
    if (/^\s*--\s*$/.test(line)) break;
    body.push(line.trim());
  }
  return body.join('\n');
}

/** Plain text of the email, without quoted replies and signatures, cut to `chars`. */
export function summaryOf(subject, text, chars = 400) {
  const text2 = cleanBody(text).replace(/\s+/g, ' ').trim();
  const s = [subject ? String(subject).trim() : null, text2].filter(Boolean).join(': ');
  return s.length > chars ? `${s.slice(0, chars - 1)}…` : s || '(no subject)';
}

/**
 * @param {{messageId?, from, to?, cc?, subject?, text?, date?}} email
 * @returns {{logged: {contact_id, name, direction}[], skipped?: string}}
 */
export async function logEmail(db, email, { actor = 'intake', ownAddresses = [] } = {}) {
  const cfg = (await setting(db, 'email_logging')) || {};
  const own = new Set([...ownAddresses, ...(cfg.ownAddresses || [])].map((a) => String(a).toLowerCase()));
  const ignore = (cfg.ignoreDomains || []).map((d) => String(d).toLowerCase());
  const from = addressesIn(email.from)[0];
  if (!from) return { logged: [], skipped: 'No sender address' };
  const others = addressesIn([...(Array.isArray(email.to) ? email.to : [email.to]), ...(Array.isArray(email.cc) ? email.cc : [email.cc])]);
  const ignored = (a) => ignore.some((d) => a.endsWith(`@${d}`) || a.endsWith(`.${d}`));
  const contacts = (await db.query('SELECT id, name, email FROM contacts WHERE email IS NOT NULL AND deleted_at IS NULL')).rows;
  const byEmail = new Map();
  for (const c of contacts) for (const a of addressesIn(c.email)) byEmail.set(a, c);

  const outgoing = own.has(from) || !byEmail.has(from);
  const targets = outgoing ? others.filter((a) => !own.has(a)) : [from];
  const summary = summaryOf(email.subject, email.text, Number(cfg.summaryChars) || 400);
  const when = email.date && !Number.isNaN(Date.parse(email.date)) ? new Date(email.date).toISOString() : new Date().toISOString();
  const ref = email.messageId ? String(email.messageId).slice(0, 300) : `${from}|${when}|${String(email.subject || '').slice(0, 100)}`;
  const logged = [];
  for (const a of targets) {
    if (ignored(a)) continue;
    const c = byEmail.get(a);
    if (!c || logged.some((x) => x.contact_id === c.id)) continue;
    const exists = (await db.query('SELECT 1 FROM contact_activities WHERE contact_id = $1 AND external_ref = $2', [c.id, ref])).rows.length;
    if (exists) continue;
    await db.query(
      "INSERT INTO contact_activities (id, contact_id, kind, direction, happened_at, summary, created_by, external_ref) VALUES ($1, $2, 'email', $3, $4, $5, $6, $7)",
      [newId(), c.id, outgoing ? 'out' : 'in', when, summary, actor, ref],
    );
    logged.push({ contact_id: c.id, name: c.name, direction: outgoing ? 'out' : 'in' });
  }
  return { logged, ...(logged.length ? {} : { skipped: 'No known contact on this email' }) };
}
