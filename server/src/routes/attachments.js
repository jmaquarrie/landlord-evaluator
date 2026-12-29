// Documents and photos on any record: POST multipart to /api/attachments/:recordType/:recordId.
// Files are stored on local disk (ATTACHMENTS_DIR) and, when switched on, copied to Google Drive
// (server/src/domain/storage.js).
//   POST /api/attachments/:recordType/:recordId/link { url, name? }  keep a web address with the files
//   PATCH /api/attachments/file/:id { filename, tags }  rename (the file itself is untouched)
//   POST /api/attachments/:recordType/:recordId/drive { files: [{ id }] }  attach files picked in Google Drive (owner)
import { createReadStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { RECORD_TYPES, RECORD_TYPE_PATHS } from '../domain/resources.js';
import { getRecord, resource } from '../domain/records.js';
import { assertCan, requireOwner } from '../domain/access.js';
import { audit } from '../domain/audit.js';
import { badRequest, HttpError, notFound } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { accessOf, actorOf } from './records.js';
import { fileHeaders } from '../domain/webSafety.js';
import { indexAttachment } from '../domain/documents.js';

// Files follow their record: you can see a file if you can see the record it's on.
async function checkRecord(db, req, recordType, recordId, mode) {
  // Files from a sender who isn't in Contacts stay on the email, which only the owner can see.
  // The same goes for a scan nobody has filed yet.
  // And for files in an Ask chat.
  // And the PDF of an invoice you sent, which is made again if it goes.
  if (['email', 'capture', 'chat', 'sales_invoice'].includes(recordType)) return requireOwner(accessOf(req));
  if (!RECORD_TYPES.includes(recordType)) throw badRequest(`record type must be one of: ${RECORD_TYPES.join(', ')}`);
  const access = accessOf(req);
  if (access.isOwner) return;
  const path = RECORD_TYPE_PATHS[recordType];
  const row = await getRecord(db, path, recordId, { access });
  await assertCan(db, resource(path), access, row, mode);
}

const READ_WAIT_MS = 5000;
const safeName = (name) => path.basename(name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'file';

import { createStorage } from '../domain/storage.js';

export default async function attachmentRoutes(app, { db, attachmentsDir, storage = createStorage({ db, dir: attachmentsDir }) }) {
  await mkdir(attachmentsDir, { recursive: true });

  app.get('/api/attachments/:recordType/:recordId', async (req) => {
    await checkRecord(db, req, req.params.recordType, req.params.recordId, 'read');
    return (await db.query(
      'SELECT id, record_type, record_id, filename, mime, size, storage, storage_key, tags, created_at, text_status, drive_file_id, link_url FROM attachments WHERE record_type = $1 AND record_id = $2 ORDER BY created_at DESC',
      [req.params.recordType, req.params.recordId],
    )).rows;
  });

  app.post('/api/attachments/:recordType/:recordId', async (req, reply) => {
    const { recordType, recordId } = req.params;
    await checkRecord(db, req, recordType, recordId, 'write');
    // A chat claims its files when the message is sent (domain/assistantFiles.js).
    if (recordType === 'chat' && recordId !== 'pending') throw badRequest('Send the file with a message');
    const tags = String(req.query.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const saved = [];
    for await (const part of req.files()) {
      const buf = await part.toBuffer();
      const id = newId();
      const filename = safeName(part.filename);
      const key = path.join(recordType, recordId.replace(/[^\w-]/g, '_'), `${id}-${filename}`);
      const where = await storage.save({ id, record_type: recordType, record_id: recordId, filename, mime: part.mimetype, storage_key: key }, buf);
      const { rows } = await db.query(
        `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
        [id, recordType, recordId, filename, part.mimetype, buf.length, where.storage, key, tags, where.drive_file_id],
      );
      await audit(db, { actor: actorOf(req), action: 'attach', recordType, recordId, after: rows[0] });
      // Read the text now so the file is searchable straight away (PDF and text files).
      const { search: _s, text_content: _t, ...row } = rows[0];
      row.text_status = await indexAttachment(db, storage, rows[0], { ocrNow: false });
      // OCR can take a while: read photos and scans after replying. Then drop the local copy if Drive has it.
      if (row.text_status === 'ocr_pending') {
        indexAttachment(db, storage, rows[0]).then(() => storage.tidy({ ...rows[0], text_status: 'ocr' })).catch(() => {});
      } else await storage.tidy({ ...rows[0], text_status: row.text_status });
      saved.push(row);
    }
    if (!saved.length) throw badRequest('No file in the upload');
    reply.code(201);
    return saved;
  });

  // Files already in Google Drive, picked with Google's picker. Kept in Drive (storage 'gdrive-link');
  // the text is read once so they show in searches.
  app.post('/api/attachments/:recordType/:recordId/drive', async (req, reply) => {
    const { recordType, recordId } = req.params;
    requireOwner(accessOf(req));
    await checkRecord(db, req, recordType, recordId, 'write');
    const files = Array.isArray(req.body?.files) ? req.body.files.slice(0, 50) : [];
    if (!files.length) throw badRequest('Pick at least one file');
    const tags = Array.isArray(req.body?.tags) ? req.body.tags.map(String).slice(0, 20) : [];
    const saved = [];
    const refused = [];
    for (const f of files) {
      let meta;
      try { meta = await storage.driveFile(f.id); } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        refused.push({ name: String(f.name || 'That file').slice(0, 120), err });
        continue; // one file Google won't share doesn't lose the others
      }
      const id = newId();
      const filename = safeName(meta.name);
      const key = path.join(recordType, recordId.replace(/[^\w-]/g, '_'), `${id}-${filename}`);
      const { rows } = await db.query(
        `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id, local_copy)
         VALUES ($1, $2, $3, $4, $5, $6, 'gdrive-link', $7, $8, $9, false) RETURNING *`,
        [id, recordType, recordId, filename, meta.mimeType || null, meta.size ? Number(meta.size) : null, key, tags, meta.id],
      );
      await audit(db, { actor: actorOf(req), action: 'attach', recordType, recordId, after: { ...rows[0], from: 'google-drive' } });
      const { search: _s, text_content: _t, ...row } = rows[0];
      // Google Docs/Sheets can't be downloaded as-is; they stay as links without searchable text.
      // Reading a big file carries on after the reply: the file is already attached.
      if (/^application\/vnd\.google-apps/.test(meta.mimeType || '') || !storage.readable(meta)) row.text_status = 'no_text';
      else {
        const reading = indexAttachment(db, storage, rows[0], { ocrNow: false })
          .then(async (status) => { if (status !== 'ocr_pending') await storage.tidy({ ...rows[0], text_status: status }); return status; })
          .catch((err) => { req.log.error(err); return 'no_text'; });
        row.text_status = await Promise.race([reading, new Promise((done) => { setTimeout(() => done(null), READ_WAIT_MS).unref(); })]);
      }
      saved.push(row);
    }
    if (refused.length) {
      const [{ name, err }] = refused;
      throw new HttpError(err.status || 400, `${saved.length ? `${saved.length} attached. ` : ''}${refused.length === 1 ? name : `${name} and ${refused.length - 1} more`} could not be attached. ${err.message}`);
    }
    reply.code(201);
    return saved;
  });

  app.post('/api/attachments/:recordType/:recordId/link', async (req, reply) => {
    const { recordType, recordId } = req.params;
    await checkRecord(db, req, recordType, recordId, 'write');
    const raw = String(req.body?.url || '').trim();
    const full = /^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    const url = URL.canParse(full) ? new URL(full) : null;
    if (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.') || url.href.length > 2000) throw badRequest('Enter a web address, such as https://example.com/file');
    const name = String(req.body?.name || '').trim().slice(0, 200) || (url.hostname + url.pathname).replace(/\/$/, '').slice(0, 200);
    const tags = Array.isArray(req.body?.tags) ? req.body.tags.map(String).slice(0, 20) : [];
    const id = newId();
    const row = (await db.query(
      `INSERT INTO attachments (id, record_type, record_id, filename, mime, storage, storage_key, tags, link_url, local_copy, text_status, search)
       VALUES ($1, $2, $3, $4, 'text/uri-list', 'link', $5, $6, $7, false, 'link', to_tsvector('english', $4)) RETURNING *`,
      [id, recordType, recordId, name, `link/${id}`, tags, url.href],
    )).rows[0];
    await audit(db, { actor: actorOf(req), action: 'attach', recordType, recordId, after: row });
    const { search: _s, text_content: _t, ...out } = row;
    reply.code(201);
    return out;
  });

  const load = async (req, mode) => {
    const row = (await db.query('SELECT * FROM attachments WHERE id = $1', [req.params.id])).rows[0];
    if (!row) throw notFound('Attachment not found');
    await checkRecord(db, req, row.record_type, row.record_id, mode);
    return row;
  };

  // A file never changes under its id, so the browser may keep it. Private: only for this sign-in.
  const keep = (reply) => reply.header('cache-control', 'private, max-age=604800').header('vary', 'authorization, cookie');

  app.get('/api/attachments/file/:id', async (req, reply) => {
    const row = await load(req, 'read');
    fileHeaders(reply, row.mime, row.filename);
    if (/^image\//.test(row.mime || '')) keep(reply);
    return reply.send(createReadStream(await storage.localFile(row)));
  });

  // A small copy of a photo, made by the browser the first time it is shown (F-521): phone photos are 3 to
  // 12 MB each, far too much for a list. 204 when there is none yet.
  app.get('/api/attachments/file/:id/small', async (req, reply) => {
    const row = await load(req, 'read');
    const file = await storage.small(row);
    if (!file) return reply.code(204).send();
    fileHeaders(reply, 'image/jpeg', 'small.jpg');
    keep(reply);
    return reply.send(createReadStream(file));
  });
  app.put('/api/attachments/file/:id/small', async (req) => {
    const row = await load(req, 'write');
    if (!/^image\//.test(row.mime || '')) throw badRequest('Only photos have a small copy.');
    const part = await req.file();
    const buf = part && await part.toBuffer();
    if (!buf?.length || buf.length > 500_000 || buf.readUInt16BE(0) !== 0xffd8) throw badRequest('Send a small JPEG.');
    await storage.saveSmall(row, buf);
    return { saved: true };
  });

  app.patch('/api/attachments/file/:id', async (req) => {
    const row = await load(req, 'write');
    const link = ['link', 'gdrive-folder'].includes(row.storage);
    let name = row.filename;
    if (req.body?.filename !== undefined) {
      name = String(req.body.filename).trim().slice(0, 200);
      if (!name) throw badRequest('Enter a name');
      if (!link) {
        name = safeName(name);
        // Without its ending the file would not open.
        const ext = path.extname(row.filename);
        if (ext && path.extname(name).toLowerCase() !== ext.toLowerCase()) name += ext;
      }
    }
    const tags = Array.isArray(req.body?.tags) ? [...new Set(req.body.tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 20) : row.tags;
    const after = (await db.query(
      `UPDATE attachments SET filename = $2, tags = $3,
         search = setweight(to_tsvector('english', $4), 'A') || to_tsvector('english', coalesce(text_content, '')) WHERE id = $1 RETURNING *`,
      [row.id, name, tags, `${name} ${tags.join(' ')}`],
    )).rows[0];
    await audit(db, { actor: actorOf(req), action: 'update', recordType: row.record_type, recordId: row.record_id, before: { filename: row.filename, tags: row.tags }, after: { filename: name, tags } });
    const { search: _s, text_content: _t, ...out } = after;
    return out;
  });

  app.delete('/api/attachments/file/:id', async (req) => {
    const row = await load(req, 'write');
    if ((await db.query("SELECT 1 FROM signing_requests WHERE (attachment_id = $1 OR certificate_attachment_id = $1) AND status IN ('sent', 'viewed', 'signed')", [row.id])).rows.length) {
      throw new HttpError(409, 'This file was sent for signing, so it is kept. If it is not signed yet, cancel the signing link first.');
    }
    await db.query("DELETE FROM signing_requests WHERE attachment_id = $1 AND status IN ('revoked','expired','declined')", [row.id]);
    await db.query('DELETE FROM attachments WHERE id = $1', [row.id]);
    await storage.remove(row);
    await audit(db, { actor: actorOf(req), action: 'detach', recordType: row.record_type, recordId: row.record_id, before: row });
    return row;
  });
}
