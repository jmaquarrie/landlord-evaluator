// Documents and photos on any record: POST multipart to /api/attachments/:recordType/:recordId.
// Files are stored on local disk (ATTACHMENTS_DIR) and, when switched on, copied to Google Drive
// (server/src/domain/storage.js).
//   POST /api/attachments/:recordType/:recordId/drive { files: [{ id }] }  attach files picked in Google Drive (owner)
import { createReadStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { RECORD_TYPES, RECORD_TYPE_PATHS } from '../domain/resources.js';
import { getRecord, resource } from '../domain/records.js';
import { assertCan, requireOwner } from '../domain/access.js';
import { audit } from '../domain/audit.js';
import { badRequest, notFound } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { accessOf, actorOf } from './records.js';
import { indexAttachment } from '../domain/documents.js';

// Files follow their record: you can see a file if you can see the record it's on.
async function checkRecord(db, req, recordType, recordId, mode) {
  // Files from a sender who isn't in Contacts stay on the email, which only the owner can see.
  // The same goes for a scan nobody has filed yet.
  // And for files in an Ask chat.
  if (['email', 'capture', 'chat'].includes(recordType)) return requireOwner(accessOf(req));
  if (!RECORD_TYPES.includes(recordType)) throw badRequest(`record type must be one of: ${RECORD_TYPES.join(', ')}`);
  const access = accessOf(req);
  if (access.isOwner) return;
  const path = RECORD_TYPE_PATHS[recordType];
  const row = await getRecord(db, path, recordId, { access });
  await assertCan(db, resource(path), access, row, mode);
}

const safeName = (name) => path.basename(name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'file';

import { createStorage } from '../domain/storage.js';

export default async function attachmentRoutes(app, { db, attachmentsDir, storage = createStorage({ db, dir: attachmentsDir }) }) {
  await mkdir(attachmentsDir, { recursive: true });

  app.get('/api/attachments/:recordType/:recordId', async (req) => {
    await checkRecord(db, req, req.params.recordType, req.params.recordId, 'read');
    return (await db.query(
      'SELECT id, record_type, record_id, filename, mime, size, storage, storage_key, tags, created_at, text_status, drive_file_id FROM attachments WHERE record_type = $1 AND record_id = $2 ORDER BY created_at DESC',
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
    for (const f of files) {
      const meta = await storage.driveFile(f.id);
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
      row.text_status = /^application\/vnd\.google-apps/.test(meta.mimeType || '') ? 'no_text'
        : await indexAttachment(db, storage, rows[0], { ocrNow: false }).catch(() => 'no_text');
      if (row.text_status !== 'ocr_pending') await storage.tidy({ ...rows[0], text_status: row.text_status }).catch(() => {});
      saved.push(row);
    }
    reply.code(201);
    return saved;
  });

  const load = async (req, mode) => {
    const row = (await db.query('SELECT * FROM attachments WHERE id = $1', [req.params.id])).rows[0];
    if (!row) throw notFound('Attachment not found');
    await checkRecord(db, req, row.record_type, row.record_id, mode);
    return row;
  };

  app.get('/api/attachments/file/:id', async (req, reply) => {
    const row = await load(req, 'read');
    reply.header('content-type', row.mime || 'application/octet-stream');
    reply.header('content-disposition', `inline; filename="${row.filename.replace(/"/g, '')}"`);
    return reply.send(createReadStream(await storage.localFile(row)));
  });

  app.delete('/api/attachments/file/:id', async (req) => {
    const row = await load(req, 'write');
    await db.query('DELETE FROM attachments WHERE id = $1', [row.id]);
    await storage.remove(row);
    await audit(db, { actor: actorOf(req), action: 'detach', recordType: row.record_type, recordId: row.record_id, before: row });
    return row;
  });
}
