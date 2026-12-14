// Documents and photos on any record: POST multipart to /api/attachments/:recordType/:recordId.
// Files are stored on local disk (ATTACHMENTS_DIR); `storage` leaves room for Google Drive later.
import { createReadStream } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RECORD_TYPES } from '../domain/resources.js';
import { audit } from '../domain/audit.js';
import { badRequest, notFound } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { actorOf } from './records.js';

const safeName = (name) => path.basename(name || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'file';

export default async function attachmentRoutes(app, { db, attachmentsDir }) {
  await mkdir(attachmentsDir, { recursive: true });

  app.get('/api/attachments/:recordType/:recordId', async (req) =>
    (await db.query(
      'SELECT * FROM attachments WHERE record_type = $1 AND record_id = $2 ORDER BY created_at DESC',
      [req.params.recordType, req.params.recordId],
    )).rows);

  app.post('/api/attachments/:recordType/:recordId', async (req, reply) => {
    const { recordType, recordId } = req.params;
    if (!RECORD_TYPES.includes(recordType)) throw badRequest(`record type must be one of: ${RECORD_TYPES.join(', ')}`);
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
      saved.push(rows[0]);
    }
    if (!saved.length) throw badRequest('No file in the upload');
    reply.code(201);
    return saved;
  });

  const load = async (id) => {
    const row = (await db.query('SELECT * FROM attachments WHERE id = $1', [id])).rows[0];
    if (!row) throw notFound('Attachment not found');
    return row;
  };

  app.get('/api/attachments/file/:id', async (req, reply) => {
    const row = await load(req.params.id);
    reply.header('content-type', row.mime || 'application/octet-stream');
    reply.header('content-disposition', `inline; filename="${row.filename.replace(/"/g, '')}"`);
    return reply.send(createReadStream(path.join(attachmentsDir, row.storage_key)));
  });

  app.delete('/api/attachments/file/:id', async (req) => {
    const row = await load(req.params.id);
    await db.query('DELETE FROM attachments WHERE id = $1', [row.id]);
    await unlink(path.join(attachmentsDir, row.storage_key)).catch(() => {});
    await audit(db, { actor: actorOf(req), action: 'detach', recordType: row.record_type, recordId: row.record_id, before: row });
    return row;
  });
}
