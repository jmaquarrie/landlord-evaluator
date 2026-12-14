// Documents and photos on any record: POST multipart to /api/attachments/:recordType/:recordId.
// Files are stored on local disk (ATTACHMENTS_DIR); `storage` leaves room for Google Drive later.
import { createReadStream } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RECORD_TYPES, RECORD_TYPE_PATHS } from '../domain/resources.js';
import { getRecord, resource } from '../domain/records.js';
import { assertCan } from '../domain/access.js';
import { audit } from '../domain/audit.js';
import { badRequest, notFound } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { accessOf, actorOf } from './records.js';
import { indexAttachment } from '../domain/documents.js';

// Files follow their record: you can see a file if you can see the record it's on.
async function checkRecord(db, req, recordType, recordId, mode) {
  if (!RECORD_TYPES.includes(recordType)) throw badRequest(`record type must be one of: ${RECORD_TYPES.join(', ')}`);
  const access = accessOf(req);
  if (access.isOwner) return;
  const path = RECORD_TYPE_PATHS[recordType];
  const row = await getRecord(db, path, recordId, { access });
  await assertCan(db, resource(path), access, row, mode);
}

const safeName = (name) => path.basename(name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'file';

export default async function attachmentRoutes(app, { db, attachmentsDir }) {
  await mkdir(attachmentsDir, { recursive: true });

  app.get('/api/attachments/:recordType/:recordId', async (req) => {
    await checkRecord(db, req, req.params.recordType, req.params.recordId, 'read');
    return (await db.query(
      'SELECT id, record_type, record_id, filename, mime, size, storage, storage_key, tags, created_at, text_status FROM attachments WHERE record_type = $1 AND record_id = $2 ORDER BY created_at DESC',
      [req.params.recordType, req.params.recordId],
    )).rows;
  });

  app.post('/api/attachments/:recordType/:recordId', async (req, reply) => {
    const { recordType, recordId } = req.params;
    await checkRecord(db, req, recordType, recordId, 'write');
    const tags = String(req.query.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    const saved = [];
    for await (const part of req.files()) {
      const buf = await part.toBuffer();
      const id = newId();
      const filename = safeName(part.filename);
      const key = path.join(recordType, recordId.replace(/[^\w-]/g, '_'), `${id}-${filename}`);
      await mkdir(path.join(attachmentsDir, path.dirname(key)), { recursive: true });
      await writeFile(path.join(attachmentsDir, key), buf);
      const { rows } = await db.query(
        `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags)
         VALUES ($1, $2, $3, $4, $5, $6, 'local', $7, $8) RETURNING *`,
        [id, recordType, recordId, filename, part.mimetype, buf.length, key, tags],
      );
      await audit(db, { actor: actorOf(req), action: 'attach', recordType, recordId, after: rows[0] });
      // Read the text now so the file is searchable straight away (PDF and text files).
      const { search: _s, text_content: _t, ...row } = rows[0];
      row.text_status = await indexAttachment(db, attachmentsDir, rows[0], { ocrNow: false });
      // OCR can take a while: read photos and scans after replying.
      if (row.text_status === 'ocr_pending') indexAttachment(db, attachmentsDir, rows[0]).catch(() => {});
      saved.push(row);
    }
    if (!saved.length) throw badRequest('No file in the upload');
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
    return reply.send(createReadStream(path.join(attachmentsDir, row.storage_key)));
  });

  app.delete('/api/attachments/file/:id', async (req) => {
    const row = await load(req, 'write');
    await db.query('DELETE FROM attachments WHERE id = $1', [row.id]);
    await unlink(path.join(attachmentsDir, row.storage_key)).catch(() => {});
    await audit(db, { actor: actorOf(req), action: 'detach', recordType: row.record_type, recordId: row.record_id, before: row });
    return row;
  });
}
