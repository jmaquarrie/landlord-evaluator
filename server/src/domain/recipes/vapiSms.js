import { normalizePhone, propertyResolver } from './calls.js';
import { createHash } from 'node:crypto';
import { badRequest, notFound } from '../errors.js';

// Vapi groups text turns in sessions. Ignore ordinary browser sessions,
// system instructions, tool messages and call transcripts.
export function sessionTexts(s) {
  const phone = s.customer?.number || s.transport?.customer?.number;
  if (
    !s.id ||
    !phone ||
    (!s.phoneNumberId && s.transport?.type !== 'twilio.sms') ||
    (s.transport?.type && s.transport.type !== 'twilio.sms') ||
    !Array.isArray(s.messages)
  )
    return [];
  return s.messages.flatMap((m, i) => {
    const direction = m.role === 'user' ? 'inbound' : ['assistant', 'bot'].includes(m.role) ? 'outbound' : null;
    const body = m.content ?? m.message;
    const time = m.createdAt || m.time || s.createdAt;
    const sent = new Date(typeof time === 'number' && time < 1e11 ? time * 1000 : time);
    if (!direction || typeof body !== 'string' || !body.trim() || !Number.isFinite(sent.valueOf())) return [];
    const id =
      'sms-' +
      createHash('sha256')
        .update(JSON.stringify([s.id, m.id ?? i]))
        .digest('hex');
    return [{ id, session: s.id, phone, direction, body, at: sent.toISOString() }];
  });
}

export async function syncTexts(db, { apiKey, fetchImpl = fetch }) {
  if (!apiKey) throw badRequest('Connect Vapi first.');
  const response = await fetchImpl('https://api.vapi.ai/session?limit=100&sortOrder=DESC', {
    headers: { authorization: 'Bearer ' + apiKey },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw badRequest('Vapi sessions returned ' + response.status);
  const data = await response.json();
  const sessions = Array.isArray(data) ? data : data.results;
  if (!Array.isArray(sessions)) throw badRequest('Invalid Vapi session list');
  const texts = sessions.flatMap(sessionTexts);
  let added = 0;
  for (let i = 0; i < texts.length; i += 100) {
    const args = [];
    const tuples = texts
      .slice(i, i + 100)
      .map(
        (t) =>
          '(' +
          [t.id, t.session, t.phone, t.direction, t.body, t.at, t.direction === 'inbound' ? 'new' : 'read']
            .map((v) => '$' + args.push(v))
            .join(',') +
          ')',
      );
    const result = await db.query(
      'INSERT INTO vapi_sms(id,session_id,phone,direction,body,sent_at,inbox_state) VALUES ' +
        tuples.join(',') +
        ' ON CONFLICT(id) DO NOTHING RETURNING id',
      args,
    );
    added += result.rows.length;
  }
  return { added };
}

const fields =
  "id, 'sms' AS media, 'vapi' AS provider, direction, phone AS contact_phone, body AS summary, sent_at AS started_at, inbox_state, remind_at";
export async function listTexts(db, q) {
  if (
    q.category ||
    q.urgency ||
    q.entity_id ||
    q.project_id ||
    q.contact_id ||
    q.deal_id ||
    q.runId ||
    q.hasRecording ||
    (q.provider && q.provider !== 'vapi')
  )
    return [];
  const args = [];
  const where = ['true'];
  if (q.property_id) {
    // Apply the same unique contact and single-property rules as for calls.
    const contacts = (await db.query('SELECT id, phone FROM contacts WHERE deleted_at IS NULL AND phone IS NOT NULL')).rows;
    const unique = new Map();
    for (const contact of contacts) {
      const phone = normalizePhone(contact.phone);
      if (phone) unique.set(phone, unique.has(phone) ? null : contact);
    }
    const propertyFor = await propertyResolver(db, { contactIds: [...unique.values()].filter(Boolean).map(c => c.id), runIds: [] });
    const phones = (await db.query('SELECT DISTINCT phone FROM vapi_sms')).rows
      .filter(r => propertyFor({}, unique.get(normalizePhone(r.phone))) === q.property_id).map(r => r.phone);
    if (!phones.length) return [];
    where.push('phone = ANY($' + args.push(phones) + ')');
  }
  if (q.inbox === 'later') where.push('remind_at>now()');
  else if (q.inbox) {
    where.push('(remind_at IS NULL OR remind_at<=now())');
    where.push('inbox_state = ANY($' + args.push(q.inbox.split(',')) + ')');
  }
  if (q.direction) where.push('direction=$' + args.push(q.direction));
  if (q.q) {
    const p = '$' + args.push('%' + q.q + '%');
    where.push('(phone ILIKE ' + p + ' OR body ILIKE ' + p + ')');
  }
  return (
    await db.query(
      'SELECT ' + fields + ' FROM vapi_sms WHERE ' + where.join(' AND ') +
        ' ORDER BY sent_at DESC,id DESC LIMIT 500 OFFSET $' + args.push(q.media === 'sms' ? Math.max(0, parseInt(q.offset,10) || 0) : 0),
      args,
    )
  ).rows;
}
export async function readText(db, id, patch) {
  if (patch) {
    const state = patch.inbox_state;
    if (state !== undefined && !['read', 'new', 'archived'].includes(state)) throw badRequest('Invalid SMS state');
    const at = state === 'archived' ? null : patch.remind_at;
    if (at != null && !Number.isFinite(Date.parse(at))) throw badRequest('Invalid reminder');
    await db.query(
      'UPDATE vapi_sms SET inbox_state=COALESCE($2,inbox_state), remind_at=CASE WHEN $3 THEN $4::timestamptz ELSE remind_at END WHERE id=$1',
      [id, state ?? null, at !== undefined, at ?? null],
    );
  }
  const row = (await db.query('SELECT ' + fields + ' FROM vapi_sms WHERE id=$1', [id])).rows[0];
  if (!row) throw notFound('SMS not found');
  return row;
}
