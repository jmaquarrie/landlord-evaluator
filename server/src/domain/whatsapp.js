// WhatsApp message logging, thread management, contact matching, and replies that pass the message check.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { audit } from './audit.js';
import { createApproval } from './approvals.js';
import { clearanceFor, useClearance } from './sendGate.js';
import { badRequest, notFound } from './errors.js';
import { publishEvent } from './events.js';
import { newId } from './ids.js';
import { postWebhook } from './lanRequest.js';
import { setting } from './settings.js';

const THREAD_STATUSES = new Set(['new', 'read', 'replied', 'archived']);
const DEFAULT_CFG = {
  enabled: false,
  mode: 'n8n',
  n8n_outbound_url: '',
  cloud_phone_number_id: '',
  verify_token: '',
  webhook_secret: '',
};

/** Normalise UK and international phone numbers to E.164 (e.g. "07700 900123" -> "+447700900123"). */
export function normalisePhone(raw) {
  let s = String(raw || '').trim().replace(/^whatsapp:/i, '').replace(/[\s().-]/g, '');
  if (!s) return '';
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (/^\+\d{7,15}$/.test(s)) return s;
  if (/^0\d{9,10}$/.test(s)) return `+44${s.slice(1)}`;
  if (/^44\d{9,10}$/.test(s)) return `+${s}`;
  if (/^\d{7,15}$/.test(s)) return `+${s}`;
  return '';
}

/** Verify Meta WhatsApp Cloud API X-Hub-Signature-256 header against raw request body. */
export function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!rawBody || !signatureHeader || !appSecret) return false;
  const sig = String(signatureHeader).trim();
  if (!sig.startsWith('sha256=')) return false;
  const got = Buffer.from(sig.slice(7), 'hex');
  const expected = createHmac('sha256', String(appSecret)).update(rawBody).digest();
  if (got.length !== expected.length) return false;
  return timingSafeEqual(got, expected);
}

/** Read WhatsApp config from settings with safe defaults. */
export async function getWhatsappConfig(db) {
  const saved = await setting(db, 'whatsapp');
  return { ...DEFAULT_CFG, ...(saved && typeof saved === 'object' ? saved : {}) };
}

/** Save WhatsApp config (never stores raw access tokens; those live in server env). */
export async function saveWhatsappConfig(db, patch = {}, { actor = 'owner' } = {}) {
  const current = await getWhatsappConfig(db);
  const mode = ['n8n', 'cloud'].includes(patch.mode) ? patch.mode : current.mode;
  const next = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    mode,
    n8n_outbound_url: typeof patch.n8n_outbound_url === 'string' ? patch.n8n_outbound_url.trim() : current.n8n_outbound_url,
    cloud_phone_number_id: typeof patch.cloud_phone_number_id === 'string' ? patch.cloud_phone_number_id.trim() : current.cloud_phone_number_id,
    verify_token: typeof patch.verify_token === 'string' ? patch.verify_token.trim() : current.verify_token,
    webhook_secret: typeof patch.webhook_secret === 'string' ? patch.webhook_secret.trim() : current.webhook_secret,
  };
  await db.query(
    `INSERT INTO settings (key, value, effective_from)
     VALUES ('whatsapp', $1::jsonb, '1900-01-01')
     ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(next)],
  );
  await audit(db, { actor, action: 'update', recordType: 'setting', recordId: 'whatsapp', after: { ...next, webhook_secret: next.webhook_secret ? '(set)' : '', verify_token: next.verify_token ? '(set)' : '' } });
  return next;
}

/** Extract normalised inbound message objects from a Meta WhatsApp Cloud API webhook payload. */
export function parseMetaWebhook(payload) {
  const messages = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value || {};
      const contacts = new Map((Array.isArray(value.contacts) ? value.contacts : []).map((c) => [c.wa_id, c.profile?.name || null]));
      const toPhone = normalisePhone(value.metadata?.display_phone_number || '');
      for (const msg of Array.isArray(value.messages) ? value.messages : []) {
        const from = normalisePhone(msg.from || '');
        const text = msg.text?.body
          || msg.image?.caption
          || msg.document?.caption
          || msg.video?.caption
          || msg.button?.text
          || msg.interactive?.button_reply?.title
          || msg.interactive?.list_reply?.title
          || (msg.type && msg.type !== 'text' ? `[${msg.type}]` : '');
        const mediaObj = msg.image || msg.document || msg.video || msg.audio || null;
        const ts = msg.timestamp ? new Date(Number(msg.timestamp) * 1000).toISOString() : new Date().toISOString();
        messages.push({
          direction: 'in',
          wa_message_id: msg.id || null,
          from,
          to: toPhone || null,
          sender_name: contacts.get(msg.from) || null,
          body: String(text || ''),
          media_url: mediaObj?.link || null,
          media_mime: mediaObj?.mime_type || null,
          received_at: ts,
          raw: msg,
        });
      }
    }
  }
  return messages;
}

/** Find a non-deleted contact matching a phone number, plus a unique linked property/entity if clear. */
export async function matchContactByPhone(db, rawPhone) {
  const target = normalisePhone(rawPhone);
  if (!target) return null;
  const rows = (await db.query("SELECT id, name, phone FROM contacts WHERE deleted_at IS NULL AND phone IS NOT NULL AND phone <> ''")).rows;
  const contact = rows.find((c) => normalisePhone(c.phone) === target);
  if (!contact) return null;
  let property_id = null;
  let entity_id = null;
  const managed = (await db.query("SELECT id, entity_id FROM properties WHERE letting_agent_id = $1 AND status <> 'sold'", [contact.id])).rows;
  if (managed.length === 1) {
    property_id = managed[0].id;
    entity_id = managed[0].entity_id;
  }
  return { contact_id: contact.id, name: contact.name, phone: contact.phone, property_id, entity_id };
}

async function resolvePropertyEntity(db, propertyId) {
  if (!propertyId) return null;
  return (await db.query('SELECT id, entity_id FROM properties WHERE id = $1', [propertyId])).rows[0] || null;
}

/** Ingest a single message object or a Meta Cloud API webhook payload. */
export async function ingestWhatsappMessage(db, input, { actor = 'whatsapp' } = {}) {
  const items = Array.isArray(input?.entry) ? parseMetaWebhook(input) : [input];
  const inserted = [];
  let skipped = 0;

  for (const item of items) {
    if (!item || typeof item !== 'object') { skipped++; continue; }
    const direction = item.direction === 'out' ? 'out' : 'in';
    const fromPhone = normalisePhone(item.from_phone || item.from || '');
    const toPhone = normalisePhone(item.to_phone || item.to || '');
    const threadPhone = normalisePhone(item.thread_phone || (direction === 'in' ? fromPhone : toPhone));
    if (!threadPhone) throw badRequest('A valid phone number (from/to/thread_phone) is required');

    const waId = item.wa_message_id ? String(item.wa_message_id).trim() : null;
    let contactId = item.contact_id || null;
    let propertyId = item.property_id || null;
    let entityId = null;

    if (!contactId) {
      const match = await matchContactByPhone(db, threadPhone);
      if (match) {
        contactId = match.contact_id;
        if (!propertyId) {
          propertyId = match.property_id;
          entityId = match.entity_id;
        }
      }
    }
    if (propertyId) {
      const prop = await resolvePropertyEntity(db, propertyId);
      if (!prop) throw badRequest('Property not found');
      entityId = prop.entity_id;
    }

    const id = newId();
    const receivedAt = item.received_at || new Date().toISOString();
    const status = direction === 'out' ? 'replied' : 'new';
    const { rows } = await db.query(
      `INSERT INTO whatsapp_messages (
         id, direction, wa_message_id, thread_phone, from_phone, to_phone, sender_name,
         body, media_url, media_mime, contact_id, property_id, entity_id, status,
         approval_id, received_at, sent_at, raw
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7,
         $8, $9, $10, $11, $12, $13, $14,
         $15, $16, $17, $18::jsonb
       )
       ON CONFLICT (wa_message_id) DO NOTHING
       RETURNING *`,
      [
        id, direction, waId, threadPhone, fromPhone || null, toPhone || null, item.sender_name || null,
        String(item.body || ''), item.media_url || null, item.media_mime || null,
        contactId, propertyId, entityId, status,
        item.approval_id || null, receivedAt, direction === 'out' ? (item.sent_at || receivedAt) : null,
        JSON.stringify(item.raw && typeof item.raw === 'object' ? item.raw : item),
      ],
    );
    if (!rows.length) {
      skipped++;
      continue;
    }
    const row = rows[0];
    await audit(db, {
      actor,
      action: direction === 'in' ? 'whatsapp_in' : 'whatsapp_out',
      recordType: 'whatsapp_message',
      recordId: row.id,
      after: { thread_phone: row.thread_phone, contact_id: row.contact_id, property_id: row.property_id, status: row.status },
    });
    publishEvent('whatsapp', { id: row.id, thread_phone: row.thread_phone, direction: row.direction }, { ownerOnly: false });
    inserted.push(row);
  }

  return { inserted, skipped };
}

function allowedEntityFilter(access, col = 'm.entity_id') {
  if (!access || access.isOwner || access.manager) return { sql: '', params: [] };
  const ids = [...(access.read || [])];
  if (!ids.length) return { sql: `AND ${col} IS NULL`, params: [] };
  return { sql: `AND (${col} IS NULL OR ${col} = ANY($1))`, params: [ids] };
}

/** List WhatsApp conversation threads ordered by latest message. */
export async function listThreads(db, { messages, offset, status, q, contact_id, property_id, project_id, limit = 100 } = {}, { access } = {}) {
  const scope = allowedEntityFilter(access, 'm.entity_id');
  const params = [...scope.params];
  const where = [`1=1 ${scope.sql}`];
  if (contact_id) { params.push(contact_id); where.push(`m.contact_id = $${params.length}`); }
  if (property_id) { params.push(property_id); where.push(`m.property_id = $${params.length}`); }

  if (project_id) {
    const pid = '$' + params.push(project_id);
    where.push(`(m.id IN (SELECT data->>'whatsappId' FROM projects WHERE id=${pid}
      UNION SELECT data->>'whatsappId' FROM tasks WHERE project_id=${pid})
      OR m.approval_id IN (SELECT id FROM approvals WHERE (record_type='project' AND record_id=${pid})
        OR (record_type='task' AND record_id IN (SELECT id FROM tasks WHERE project_id=${pid}))))`);
  }

  const lim = Math.min(Math.max(Number(limit) || 100, 1), 1000);
  if (messages === 'true' && property_id) {
    return (await db.query('SELECT m.id,m.thread_phone,m.body,m.received_at FROM whatsapp_messages m WHERE ' +
      where.join(' AND ') + ' ORDER BY m.received_at DESC, m.id DESC LIMIT $' + params.push(lim) + ' OFFSET $' + params.push(Math.max(0, parseInt(offset,10) || 0)), params)).rows;
  }
  // Rank only the visible messages, then load the body for one message per phone.
  const { rows } = await db.query(
    `WITH ranked AS (
       SELECT m.id, row_number() OVER w AS pos,
         count(*) OVER phone AS message_count,
         count(*) FILTER (WHERE direction='in' AND status='new' AND (remind_at IS NULL OR remind_at<=now())) OVER phone AS unread_count
       FROM whatsapp_messages m WHERE ${where.join(' AND ')}
       WINDOW phone AS (PARTITION BY m.thread_phone), w AS (phone ORDER BY m.received_at DESC, m.id DESC)
     )
     SELECT m.thread_phone, m.contact_id, c.name AS contact_name, m.sender_name, coalesce(labels.tags, '{}'::text[]) AS tags,
       m.property_id, p.name AS property_name, m.entity_id, m.body AS last_message,
       m.direction AS last_direction, m.received_at AS last_at, m.status, m.remind_at,
       r.unread_count::int, r.message_count::int
     FROM ranked r JOIN whatsapp_messages m ON m.id=r.id LEFT JOIN whatsapp_thread_labels labels ON labels.thread_phone=m.thread_phone
     LEFT JOIN contacts c ON c.id=m.contact_id LEFT JOIN properties p ON p.id=m.property_id
     WHERE r.pos=1 ORDER BY m.received_at DESC, m.id DESC`, params,
  );

  let threads = rows;
  if (status === 'unread' || status === 'new') threads = threads.filter((t) => t.unread_count > 0);
  else if (status && THREAD_STATUSES.has(status)) threads = threads.filter((t) => t.status === status);
  if (q) {
    const term = String(q).trim().toLowerCase();
    threads = threads.filter((t) =>
      [t.thread_phone, t.contact_name, t.sender_name, t.property_name, t.last_message]
        .some((v) => String(v || '').toLowerCase().includes(term)),
    );
  }
  return threads.slice(0, lim);
}

/** Return one page of history plus any pending reply approvals for that phone. */
export async function getThread(db, rawPhone, before = null) {
  const phone = normalisePhone(rawPhone);
  if (!phone) throw badRequest('Invalid phone number');
  const messages = (await db.query(
    `SELECT m.*, c.name AS contact_name, p.name AS property_name
       FROM whatsapp_messages m
       LEFT JOIN contacts c ON c.id = m.contact_id
       LEFT JOIN properties p ON p.id = m.property_id
      WHERE m.thread_phone = $1 AND ($2::text IS NULL OR (m.received_at,m.id) <
        (SELECT received_at,id FROM whatsapp_messages WHERE id=$2 AND thread_phone=$1))
      ORDER BY m.received_at DESC, m.id DESC LIMIT 101`,
    [phone, before],
  )).rows;
  const more = messages.length > 100;
  if (more) messages.pop();
  messages.reverse();
  if (!messages.length) throw notFound('WhatsApp thread not found');
  const pending = (await db.query(
    `SELECT id, status, title, summary, payload, result, created_at
       FROM approvals
      WHERE kind = 'message'
        AND (status IN ('pending', 'approved')
          OR (status = 'failed' AND created_at > COALESCE((SELECT max(created_at) FROM whatsapp_messages WHERE thread_phone = $1 AND direction = 'out'), '-infinity')))
        AND payload->>'action' = 'send_whatsapp'
        AND payload->>'to_phone' = $1
      ORDER BY created_at DESC`,
    [phone],
  )).rows;
  const last = messages.at(-1);
  return {
    thread_phone: phone,
    contact_id: last.contact_id, contact_name: last.contact_name,
    sender_name: last.sender_name, property_id: last.property_id,
    property_name: last.property_name, entity_id: last.entity_id,
    more,
    status: last.status,
    unread_count: (await db.query(
      "SELECT count(*)::int AS n FROM whatsapp_messages WHERE thread_phone=$1 AND direction='in' AND status='new' AND (remind_at IS NULL OR remind_at<=now())",
      [phone],
    )).rows[0].n,
    messages,
    pending_approvals: pending,
  };
}

/** Update thread status (read/replied/archived) and/or link it to a contact/property. */
export async function updateThread(db, rawPhone, patch = {}, { actor = 'owner' } = {}) {
  const phone = normalisePhone(rawPhone);
  if (!phone) throw badRequest('Invalid phone number');
  // Restore only the exact messages changed by the batch. Later replies keep their own state.
  if (patch.undo) {
    if (!Array.isArray(patch.undo) || !patch.undo.length || patch.undo.some(r => !THREAD_STATUSES.has(r?.status))) {
      throw badRequest('Invalid undo data');
    }
    const restored = await db.query(`UPDATE whatsapp_messages m
      SET status=u.status, remind_at=u.remind_at, updated_at=now()
      FROM jsonb_to_recordset($2::jsonb) AS u(id text, status text, remind_at timestamptz, stamp timestamptz)
      WHERE m.thread_phone=$1 AND m.id=u.id AND m.updated_at=u.stamp RETURNING m.id`, [phone, JSON.stringify(patch.undo)]);
    if (!restored.rows.length) throw badRequest('The conversation has changed.');
    await audit(db, { actor, action:'update', recordType:'whatsapp_thread', recordId:phone, after:{ restored:restored.rows.length } });
    return { restored:restored.rows.length };
  }
  const sets = ['updated_at = now()'];
  const params = [];

  if (patch.tags !== undefined && (!Array.isArray(patch.tags) || patch.tags.length > 50 || patch.tags.some((t) => typeof t !== 'string' || t.length > 60)))
    throw badRequest('Use up to 50 tags of 60 characters each.');
  if (patch.remind_at !== undefined || patch.status === 'archived') {
    const at = patch.status === 'archived' ? null : patch.remind_at;
    if (at !== null && !Number.isFinite(Date.parse(at))) throw badRequest('Invalid reminder');
    sets.push(`remind_at = $${params.push(at)}`);
  }
  if (patch.status !== undefined) {
    if (!THREAD_STATUSES.has(patch.status)) throw badRequest('Invalid thread status');
    params.push(patch.status);
    sets.push(`status = $${params.length}`);
  }
  if (patch.contact_id !== undefined) {
    params.push(patch.contact_id || null);
    sets.push(`contact_id = $${params.length}`);
  }
  if (patch.property_id !== undefined) {
    let entityId = null;
    if (patch.property_id) {
      const prop = await resolvePropertyEntity(db, patch.property_id);
      if (!prop) throw badRequest('Property not found');
      entityId = prop.entity_id;
    }
    params.push(patch.property_id || null);
    sets.push(`property_id = $${params.length}`);
    params.push(entityId);
    sets.push(`entity_id = $${params.length}`);
  }

  params.push(phone);
  // Relinking the current message must not rewrite the agent's earlier instructions.
  const link = patch.contact_id !== undefined || patch.property_id !== undefined;
  const target = link ? `AND id = (SELECT id FROM whatsapp_messages WHERE thread_phone=$${params.length}
    ORDER BY received_at DESC, id DESC LIMIT 1)` : '';
  const snapshot = patch.captureUndo && !link && patch.tags === undefined;
  const { rows: changed } = await db.query(snapshot
    ? `WITH prior AS MATERIALIZED (SELECT id, status, remind_at FROM whatsapp_messages WHERE thread_phone=$${params.length} FOR UPDATE)
       UPDATE whatsapp_messages m SET ${sets.join(', ')} FROM prior WHERE m.id=prior.id
       RETURNING m.id,prior.status,prior.remind_at,m.updated_at::text AS stamp`
    : `UPDATE whatsapp_messages SET ${sets.join(', ')} WHERE thread_phone = $${params.length} ${target} RETURNING id`, params);
  if (!changed.length) throw notFound('WhatsApp thread not found');
  if (patch.tags !== undefined) {
    const tags = [...new Set(patch.tags.map((t) => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))];
    await db.query(`INSERT INTO whatsapp_thread_labels (thread_phone, tags) VALUES ($1, $2)
      ON CONFLICT (thread_phone) DO UPDATE SET tags=excluded.tags`, [phone, tags]);
  }
  await audit(db, { actor, action: 'update', recordType: 'whatsapp_thread', recordId: phone, after: patch });
  return snapshot ? { undo: changed } : getThread(db, phone);
}

/** Prepare a WhatsApp message. `by` says who pressed Send, which decides whether it waits (domain/sendGate.js). */
export async function proposeWhatsappReply(db, { to_phone, body, contact_id = null, property_id = null, reply_to_id = null }, { actor = 'owner', notify = null, by = {} } = {}) {
  const normPhone = normalisePhone(to_phone);
  if (!normPhone) throw badRequest('A valid phone number is required');
  const text = String(body || '').trim();
  if (!text) throw badRequest('Message body is required');

  let entity_id = null;
  let resolvedContactId = contact_id || null;
  let label = normPhone;
  if (resolvedContactId) {
    const c = (await db.query('SELECT id, name FROM contacts WHERE id = $1', [resolvedContactId])).rows[0];
    if (c) label = `${c.name} (${normPhone})`;
  } else {
    const match = await matchContactByPhone(db, normPhone);
    if (match) {
      resolvedContactId = match.contact_id;
      label = `${match.name} (${normPhone})`;
      if (!property_id) { property_id = match.property_id; entity_id = match.entity_id; }
    }
  }
  if (property_id) {
    const prop = await resolvePropertyEntity(db, property_id);
    if (!prop) throw badRequest('Property not found');
    entity_id = prop.entity_id;
  }

  const target = (await db.query(
    `SELECT id FROM whatsapp_messages WHERE thread_phone=$1 AND direction='in'
      AND ($2::text IS NULL OR id=$2) ORDER BY received_at DESC,id DESC LIMIT 1`,
    [normPhone, reply_to_id || null],
  )).rows[0];
  if (reply_to_id && !target) throw badRequest('Choose an incoming message from this conversation.');
  return createApproval(db, {
    kind: 'message',
    executor: 'app',
    entity_id,
    record_type: resolvedContactId ? 'contact' : null,
    record_id: resolvedContactId || null,
    title: `Send WhatsApp to ${label}`,
    summary: text.slice(0, 140),
    payload: {
      action: 'send_whatsapp',
      to_phone: normPhone,
      body: text,
      contact_id: resolvedContactId,
      property_id: property_id || null,
      reply_to_id: target?.id || null,
    },
  }, { actor, notify, ...by });
}

/** Dispatch an approved WhatsApp reply via n8n webhook or Meta WhatsApp Cloud API. */
export async function sendApprovedWhatsapp(db, approval, { fetchImpl = fetch, env = process.env, actor = 'app' } = {}) {
  const p = approval.payload || {};
  const toPhone = normalisePhone(p.to_phone);
  const body = String(p.body || '').trim();
  if (!toPhone || !body) return { ok: false, result: { error: 'Approval is missing recipient phone or message body.' } };

  const cfg = await getWhatsappConfig(db);
  let waMessageId = null;
  const clearance = await clearanceFor(db, approval.id);
  const message = { channel: 'whatsapp', to: toPhone, body: p.body };

  if (cfg.mode === 'cloud') {
    const token = env.WHATSAPP_ACCESS_TOKEN;
    if (!cfg.cloud_phone_number_id || !token) {
      return { ok: false, result: { error: 'Configure the Cloud API phone number ID and WHATSAPP_ACCESS_TOKEN env var first.' } };
    }
    const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.cloud_phone_number_id)}/messages`;
    useClearance(clearance, message);
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toPhone.replace(/^\+/, ''),
        type: 'text',
        text: { body },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, result: { error: data?.error?.message || `WhatsApp Cloud API returned ${res.status}` } };
    waMessageId = data?.messages?.[0]?.id || null;
  } else {
    if (!cfg.n8n_outbound_url) {
      return { ok: false, result: { error: 'Configure a WhatsApp n8n webhook URL or Cloud API phone number ID in WhatsApp settings first.' } };
    }
    let target;
    try { target = new URL(cfg.n8n_outbound_url); } catch { return { ok: false, result: { error: 'The n8n address in WhatsApp setup is not a full web address.' } }; }
    // n8n at home often has its own certificate, which plain fetch refuses.
    useClearance(clearance, message);
    const res = await postWebhook(target, JSON.stringify({
      to: toPhone,
      body,
      approval_id: approval.id,
      contact_id: p.contact_id || null,
      property_id: p.property_id || null,
    }), { fetchImpl, headers: cfg.webhook_secret ? { 'x-webhook-secret': cfg.webhook_secret } : {} });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, result: { error: data?.error || `n8n webhook returned ${res.status}` } };
    waMessageId = data?.wa_message_id || data?.message_id || null;
  }

  if (!waMessageId) return { ok: false, result: { uncertain: true,
    error: 'No WhatsApp message ID returned. Check delivery before retrying.' } };

  const saved = await ingestWhatsappMessage(db, {
    direction: 'out',
    wa_message_id: waMessageId,
    thread_phone: toPhone,
    to_phone: toPhone,
    body,
    contact_id: p.contact_id || null,
    property_id: p.property_id || null,
    approval_id: approval.id,
    sent_at: new Date().toISOString(),
    raw: { mode: cfg.mode, approval_id: approval.id },
  }, { actor });

  await db.query(
    `UPDATE whatsapp_messages
        SET status = 'replied', updated_at = now()
      WHERE thread_phone = $1 AND id = $2 AND direction = 'in' AND status IN ('new', 'read')`,
    [toPhone, p.reply_to_id || null],
  );
  return { ok: true, result: { message_id: saved.inserted[0]?.id || null, wa_message_id: waMessageId, to: toPhone } };
}
