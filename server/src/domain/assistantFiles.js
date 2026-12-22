// Files in the Ask assistant: sent with a message, read for the model, and saved where they belong.
// A file sent in a chat waits there (record_type 'chat') and moves to the first record it is saved
// to. After that, or when it already lives somewhere else, another record gets its own copy.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { audit } from './audit.js';
import { unreadable, withText } from './emailFiles.js';
import { badRequest, notFound } from './errors.js';
import { newId } from './ids.js';
import { getRecord } from './records.js';
import { RECORD_TYPE_PATHS } from './resources.js';
import { setting } from './settings.js';

export const MAX_FILES = 10;
const PART = 12000; // characters of a file given at once
const MAX_PHOTO = 6 * 1024 * 1024;
const PHOTO = /^image\/(png|jpe?g|webp|gif)$/i;
const WAITING_DAYS = 7;

const brief = (f) => ({ file_id: f.id, filename: f.filename, type: f.mime, size: f.size, on: f.record_type === 'chat' ? 'this chat, not saved to a record yet' : `${f.record_type} ${f.record_id}` });
const row = async (db, id) => {
  const f = (await db.query('SELECT * FROM attachments WHERE id = $1', [String(id || '')])).rows[0];
  if (!f) throw notFound('That file was not found. It may have been deleted.');
  return f;
};

/** The files named in a message, checked: only ones just uploaded, or already in this chat. */
export async function filesToSend(db, ids, conversationId) {
  if (ids === undefined || ids === null) return [];
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw badRequest('files is a list of file IDs');
  const wanted = [...new Set(ids)];
  if (wanted.length > MAX_FILES) throw badRequest(`Add up to ${MAX_FILES} files at a time.`);
  const { rows } = await db.query("SELECT * FROM attachments WHERE id = ANY($1) AND record_type = 'chat' AND record_id IN ('pending', $2)", [wanted, conversationId || 'pending']);
  if (rows.length !== wanted.length) throw badRequest('One of the files is no longer there. Add it again.');
  return wanted.map((id) => rows.find((r) => r.id === id));
}

/** Files on each message, for the chat to show. */
export async function messageFiles(db, messages) {
  const ids = [...new Set(messages.flatMap((m) => m.file_ids || []))];
  if (!ids.length) return new Map();
  const { rows } = await db.query('SELECT id, filename, mime, size, record_type, record_id, storage, drive_file_id FROM attachments WHERE id = ANY($1)', [ids]);
  return new Map(rows.map((r) => [r.id, r]));
}

/** Deletes a chat's files that were never saved to a record. */
export async function dropChatFiles(db, storage, conversationId) {
  const { rows } = await db.query("DELETE FROM attachments WHERE record_type = 'chat' AND record_id = $1 RETURNING *", [conversationId]);
  for (const f of rows) await storage?.remove(f);
}

/** Files picked but never sent. */
export async function dropUnsentFiles(db, storage) {
  const { rows } = await db.query(`DELETE FROM attachments WHERE record_type = 'chat' AND record_id = 'pending' AND created_at < now() - interval '${WAITING_DAYS} days' RETURNING *`);
  for (const f of rows) await storage?.remove(f);
}

/** One file for the model: its text, and the picture itself when it is a photo. */
export async function readForModel(db, storage, id, { offset = 0, size = PART } = {}) {
  const f = await withText(db, storage, await row(db, id));
  const all = f.text_content?.trim() || '';
  const from = Number.isInteger(offset) && offset > 0 ? offset : 0;
  let image = null;
  if (!from && storage && PHOTO.test(f.mime || '') && (await setting(db, 'capture'))?.photosToAi !== false) {
    const data = await storage.localFile(f).then((p) => readFile(p)).catch(() => null);
    if (data && data.length <= MAX_PHOTO) image = { mime: f.mime, data: data.toString('base64') };
  }
  return {
    info: {
      ...brief(f),
      ...(all ? { text: all.slice(from, from + size) } : { problem: image ? 'No text could be read, so look at the picture.' : unreadable(f) }),
      ...(image ? { picture: 'included with this message' } : {}),
      ...(all.length > from + size ? { more: `Read on with read_file and offset ${from + size} (${all.length} characters in all).` } : {}),
    },
    image,
  };
}

/** Files on a record or an email. */
export async function listFiles(db, { type, id, email_id: emailId }) {
  const { rows } = emailId
    ? await db.query('SELECT * FROM attachments WHERE email_id = $1 ORDER BY created_at DESC LIMIT 40', [String(emailId)])
    : await db.query('SELECT * FROM attachments WHERE record_type = $1 AND record_id = $2 ORDER BY created_at DESC LIMIT 40', [recordType(type), String(id || '')]);
  return rows.map(brief);
}

/** 'contacts' or 'contact' to 'contact'. */
function recordType(type) {
  const found = Object.entries(RECORD_TYPE_PATHS).find(([one, many]) => type === one || type === many);
  if (!found) throw badRequest(`Files can be saved on: ${Object.values(RECORD_TYPE_PATHS).join(', ')}. For anything else use the project or property it belongs to.`);
  return found[0];
}

const placeOf = (type, r) => {
  const id = encodeURIComponent(r.id);
  if (type === 'property') return `#/property/${id}/documents`;
  if (type === 'deal') return `#/deal/${id}/viewing`;
  if (type === 'task') return `#/tasks/${encodeURIComponent(r.project_id)}/${id}`;
  if (type === 'viewing') return `#/calendar/${id}`;
  if (['contact', 'company', 'project', 'entity'].includes(type)) return `#/${type}/${id}`;
  return r.property_id ? `#/property/${encodeURIComponent(r.property_id)}` : { loan: '#/finance/loans', insurance: '#/finance/insurance', ledger: '#/finance/transactions' }[type] || '#/portfolio';
};
const nameOf = (type, r) => String(r.name || r.title || r.data?.address || r.address || r.lender || r.insurer || r.rule_key?.replace(/_/g, ' ') || r.description || type).slice(0, 160);

/** The record files are going to, checked before anything moves. */
export async function placeFor(db, type, id) {
  const kind = recordType(type);
  const r = await getRecord(db, RECORD_TYPE_PATHS[kind], String(id || ''));
  if (r.deleted_at || r.archived_at) throw badRequest('Choose an active record.');
  return { type: kind, id: r.id, name: nameOf(kind, r), path: placeOf(kind, r), record: r };
}

/**
 * Puts files on a record. Returns [{ id, filename, how, from }] for the card and Undo, where `how`
 * is 'moved' out of the chat, 'copied', or 'there' when the same file is on that record already.
 */
export async function putFiles(db, storage, ids, place, { conversationId, tags = [], actor }) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_FILES) throw badRequest(`Give file_ids: a list of 1 to ${MAX_FILES} files.`);
  const files = [];
  for (const id of new Set(ids)) files.push(await row(db, id));
  const labels = (Array.isArray(tags) ? tags : []).map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 5);
  const out = [];
  for (const f of files) {
    if (f.record_type === place.type && f.record_id === place.id) { out.push({ id: f.id, filename: f.filename, how: 'there' }); continue; }
    let saved;
    const mine = f.record_type === 'chat' && f.record_id === conversationId;
    if (mine) {
      saved = (await db.query(
        `UPDATE attachments SET record_type = $2, record_id = $3, tags = (SELECT coalesce(array_agg(DISTINCT t), '{}') FROM unnest(coalesce(tags, '{}') || $4::text[]) t) WHERE id = $1 RETURNING *`,
        [f.id, place.type, place.id, labels])).rows[0];
    } else {
      const id = newId();
      const key = path.join(place.type, place.id.replace(/[^\w-]/g, '_'), `${id}-${f.filename}`);
      // A file linked from the owner's own Drive stays one file there: the copy is another link.
      const link = /^gdrive-/.test(f.storage || '');
      const where = link ? { storage: f.storage, drive_file_id: f.drive_file_id }
        : await storage.save({ id, record_type: place.type, record_id: place.id, filename: f.filename, mime: f.mime, storage_key: key }, await readFile(await storage.localFile(f)));
      saved = (await db.query(
        `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id, local_copy, text_content, text_status, search)
         SELECT $1, $2, $3, filename, mime, size, $4, $5, $6, $7, $8, text_content, text_status, search FROM attachments WHERE id = $9 RETURNING *`,
        [id, place.type, place.id, where.storage, key, labels, where.drive_file_id, !link, f.id])).rows[0];
    }
    const { text_content: _t, search: _s, ...after } = saved;
    await audit(db, { actor, action: 'attach', recordType: place.type, recordId: place.id, after });
    out.push({ id: saved.id, filename: saved.filename, how: mine ? 'moved' : 'copied', mime: saved.mime });
  }
  return out;
}

/** Undo: back to the chat it came from, or the copy removed. Returns files to delete from disk once saved. */
export async function takeBack(tx, files, place, { conversationId, actor }) {
  const gone = [];
  for (const { id, how } of files) {
    const at = [id, place.type, place.id];
    const f = (how === 'copied'
      ? await tx.query('DELETE FROM attachments WHERE id = $1 AND record_type = $2 AND record_id = $3 RETURNING *', at)
      : await tx.query("UPDATE attachments SET record_type = 'chat', record_id = $4, tags = '{}' WHERE id = $1 AND record_type = $2 AND record_id = $3 RETURNING *", [...at, conversationId])).rows[0];
    if (!f) return null;
    if (how === 'copied') gone.push(f);
    await audit(tx, { actor, action: 'detach', recordType: place.type, recordId: place.id, before: { id, filename: f.filename } });
  }
  return gone;
}
