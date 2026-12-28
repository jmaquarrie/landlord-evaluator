// The files that go out with an approved email (approvals.file_ids).
import { readFile } from 'node:fs/promises';
import { HttpError } from './errors.js';

/** @returns {Promise<{ filename, mime, data: Buffer }[]>}  All of them or none: an email never leaves without a file it should have. */
export async function filesToSend(db, storage, ids = []) {
  const files = [];
  for (const id of ids || []) {
    const row = (await db.query('SELECT * FROM attachments WHERE id = $1', [id])).rows[0];
    if (!row || !storage) throw new HttpError(404, 'The file is missing from the server');
    files.push({ filename: row.filename, mime: row.mime || 'application/octet-stream', data: await readFile(await storage.localFile(row)) });
  }
  return files;
}
