// Scans (server/src/domain/captures.js). Owner only; saving to a record needs a person.
//   POST /api/captures            multipart: files, and an optional `note` field
//   POST /api/captures/email      { emailId, fileId } a file that came by email
//   GET  /api/captures?status=open|done, GET /api/captures/:id
//   POST /api/captures/:id/plan   { reading } what saving would change, without saving
//   POST /api/captures/:id/read | apply | dismiss
import path from 'node:path';
import { forbidden, requireOwner } from '../domain/access.js';
import {
  applyCapture, captureEmailFile, createCapture, dismissCapture, getCapture, listCaptures, planFor, readCapture,
} from '../domain/captures.js';
import { badRequest } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { accessOf, actorOf } from './records.js';

const safeName = (name) => path.basename(name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'file';
const READABLE = /^(image\/|application\/pdf|text\/plain|application\/vnd\.openxmlformats)/;
const MAX_FILES = 10;

/** Reads scans after the reply has gone, one at a time: each may run the text reader and one AI call. */
export function scanReader({ db, storage, ai = null, env = process.env, fetchImpl = fetch, log }) {
  let queue = Promise.resolve();
  return (id, actor = 'captures') => {
    queue = queue.then(() => readCapture(db, id, { storage, ai, env, fetchImpl, actor })).catch(async (err) => {
      log.warn(err, 'scan');
      await db.query("UPDATE captures SET status = 'review', problem = $2, updated_at = now() WHERE id = $1 AND status = 'reading'", [id, 'This could not be read. Try again, or fill in the details.']).catch(() => {});
    });
    return queue;
  };
}

export default async function captureRoutes(app, { db, storage, read }) {
  // Anything left half-read by a restart is handed back.
  await db.query("UPDATE captures SET status = 'review', problem = 'Reading was interrupted. Press Read again.' WHERE status = 'reading'");
  const person = (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('Saving a scan to a record needs a person');
  };

  app.post('/api/captures', async (req, reply) => {
    requireOwner(accessOf(req));
    const id = newId();
    const ids = [];
    let note = null;
    const files = [];
    for await (const part of req.parts()) {
      if (part.type !== 'file') { if (part.fieldname === 'note') note = String(part.value || ''); continue; }
      const mime = part.mimetype || '';
      const buf = await part.toBuffer();
      if (!READABLE.test(mime)) throw badRequest('Use a photo, PDF, Word or Excel file.');
      if (buf.length) files.push({ mime, buf, filename: safeName(part.filename) });
    }
    if (!files.length) throw badRequest('Add a photo or file.');
    if (files.length > MAX_FILES) throw badRequest(`Add up to ${MAX_FILES} pages at a time.`);
    for (const f of files) {
      const attId = newId();
      const key = path.join('capture', id, `${attId}-${f.filename}`);
      const where = await storage.save({ id: attId, record_type: 'capture', record_id: id, filename: f.filename, mime: f.mime, storage_key: key }, f.buf);
      await db.query(
        `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id)
         VALUES ($1, 'capture', $2, $3, $4, $5, $6, $7, '{scan}', $8)`,
        [attId, id, f.filename, f.mime, f.buf.length, where.storage, key, where.drive_file_id]);
      ids.push(attId);
    }
    const cap = await createCapture(db, { id, note, attachmentIds: ids, actor: actorOf(req) });
    read(id, actorOf(req));
    reply.code(201);
    return { id: cap.id, status: cap.status };
  });

  app.post('/api/captures/email', async (req, reply) => {
    requireOwner(accessOf(req));
    const out = await captureEmailFile(db, String(req.body?.emailId || ''), String(req.body?.fileId || ''), { actor: actorOf(req) });
    if (!out.existing) { read(out.id, actorOf(req)); reply.code(201); }
    return { id: out.id, status: out.status };
  });

  app.get('/api/captures', async (req) => {
    requireOwner(accessOf(req));
    return listCaptures(db, { status: req.query.status === 'done' ? 'done' : 'open', limit: req.query.limit });
  });
  app.get('/api/captures/:id', async (req) => {
    requireOwner(accessOf(req));
    return getCapture(db, req.params.id);
  });
  app.post('/api/captures/:id/plan', async (req) => {
    requireOwner(accessOf(req));
    await getCapture(db, req.params.id);
    return planFor(db, req.body?.reading || {});
  });
  app.post('/api/captures/:id/read', async (req) => {
    requireOwner(accessOf(req));
    const r = await db.query("UPDATE captures SET status = 'reading', problem = NULL, updated_at = now() WHERE id = $1 AND status = 'review' RETURNING id", [req.params.id]);
    if (r.rows.length) read(req.params.id, actorOf(req));
    return getCapture(db, req.params.id);
  });
  app.post('/api/captures/:id/apply', async (req) => {
    person(req);
    return applyCapture(db, req.params.id, req.body || {}, { access: { ...accessOf(req), actor: actorOf(req) } });
  });
  app.post('/api/captures/:id/dismiss', async (req) => {
    person(req);
    return dismissCapture(db, req.params.id, { storage, actor: actorOf(req) });
  });

  // PWA Web Share Target: shared files go to Scans; shared links go to Deal Inbox.
  app.post('/api/share-target', async (req, reply) => {
    requireOwner(accessOf(req));
    let title = '';
    let text = '';
    let sharedUrl = '';
    const files = [];
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const mime = part.mimetype || '';
        const buf = await part.toBuffer();
        if (buf.length && READABLE.test(mime)) files.push({ mime, buf, filename: safeName(part.filename) });
      } else if (part.fieldname === 'title') title = String(part.value || '');
      else if (part.fieldname === 'text') text = String(part.value || '');
      else if (part.fieldname === 'url') sharedUrl = String(part.value || '');
    }
    if (files.length) {
      const id = newId();
      const ids = [];
      for (const f of files.slice(0, MAX_FILES)) {
        const attId = newId();
        const key = path.join('capture', id, `${attId}-${f.filename}`);
        const where = await storage.save({ id: attId, record_type: 'capture', record_id: id, filename: f.filename, mime: f.mime, storage_key: key }, f.buf);
        await db.query(
          `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id)
           VALUES ($1, 'capture', $2, $3, $4, $5, $6, $7, '{scan,share}', $8)`,
          [attId, id, f.filename, f.mime, f.buf.length, where.storage, key, where.drive_file_id],
        );
        ids.push(attId);
      }
      const note = [title, text].filter(Boolean).join(' — ').slice(0, 500) || null;
      await createCapture(db, { id, note, attachmentIds: ids, actor: actorOf(req) });
      read(id, actorOf(req));
      return reply.redirect(`/#/scan/${id}`);
    }
    const found = (sharedUrl && /^https?:\/\//i.test(sharedUrl.trim()) ? sharedUrl.trim() : '')
      || (String(text).match(/https?:\/\/[^\s<>'"]+/i)?.[0] || '');
    if (found) {
      const qs = new URLSearchParams({ clipUrl: found, ...(title ? { clipTitle: title.slice(0, 160) } : {}) });
      return reply.redirect(`/#/deal-inbox?${qs.toString()}`);
    }
    return reply.redirect('/#/scan');
  });
}
