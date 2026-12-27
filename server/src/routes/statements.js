// Letting agent statements. Owner only: statements cover every entity at once.
//   POST /api/statements               multipart PDF, Word, Excel or CSV (field "file"), or JSON {text, filename}
//        ?agent_contact_id=&parser=rules|ai   (also accepted as multipart fields / JSON keys)
//   GET  /api/statements[?status=draft]  list
//   GET  /api/statements/:id             statement, lines, checks, split by entity
//   GET  /api/statements/:id/file        the original PDF
//   PATCH /api/statements/:id            period, payout, agent, status draft|rejected
//   POST /api/statements/:id/lines       add a line;  PATCH/DELETE /api/statements/:id/lines/:lineId
//   POST /api/statements/:id/reparse     {parser}
//   POST /api/statements/:id/post        {force}  -> ledger lines
//   DELETE /api/statements/:id           drafts and rejected only
import { createReadStream } from 'node:fs';
import { fileHeaders } from '../domain/webSafety.js';
import path from 'node:path';
import { requireOwner } from '../domain/access.js';
import { agentContact } from '../domain/agencies.js';
import { badRequest, notFound } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { officeKind, officeToText } from '../domain/officeText.js';
import { pdfToText } from '../domain/statementParser.js';
import {
  aiConfig, createStatement, deleteLine, deleteStatement, getStatement, listStatements, postStatement,
  reparseStatement, statementDetail, updateStatement, upsertLine,
} from '../domain/statements.js';
import { scanAgents } from '../domain/agentWatch.js';
import { createStorage } from '../domain/storage.js';
import { accessOf, actorOf } from './records.js';

const safeName = (name) => path.basename(name || 'statement.pdf').replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'statement.pdf';

/** The words in an uploaded statement: PDF, Word, Excel or CSV. */
async function textOf(f) {
  const kind = officeKind(f.filename, f.mime);
  const pdf = f.buf.subarray(0, 5).toString() === '%PDF-';
  if (/\.(doc|xls)$/i.test(f.filename)) throw badRequest(`${f.filename} is an older Office file. Save it as .docx, .xlsx or PDF and try again.`);
  if (!pdf && !kind && !/\.csv$/i.test(f.filename)) throw badRequest(`${f.filename} is not a PDF, Word, Excel or CSV file`);
  try {
    if (pdf) return await pdfToText(f.buf);
    return kind ? officeToText(f.buf, kind) : f.buf.toString('utf8');
  } catch {
    throw badRequest(`${f.filename} could not be read. It may be damaged or password protected.`);
  }
}

export default async function statementRoutes(app, { db, attachmentsDir, ai = aiConfig(), fetchImpl, storage = createStorage({ db, dir: attachmentsDir }) }) {
  app.addHook('preHandler', async (req) => {
    if (req.routeOptions.url?.startsWith('/api/statements')) requireOwner(accessOf(req));
  });

  const parserOf = (value) => {
    const p = value || (ai ? process.env.STATEMENT_PARSER || 'rules' : 'rules');
    if (!['rules', 'ai'].includes(p)) throw badRequest('parser must be rules or ai');
    if (p === 'ai' && !ai) throw badRequest('The AI reader is not set up on the server (STATEMENT_AI_URL, STATEMENT_AI_MODEL)');
    return p;
  };

  app.get('/api/statements/config', async () => ({ aiAvailable: Boolean(ai), aiModel: ai?.model || null }));

  app.get('/api/statements', async (req) => listStatements(db, { status: req.query.status }));

  app.post('/api/statements', async (req, reply) => {
    const actor = actorOf(req);
    const opts = { ...req.query };
    const created = [];
    if (req.isMultipart()) {
      const files = [];
      for await (const part of req.parts()) {
        if (part.type === 'file') files.push({ filename: safeName(part.filename), mime: part.mimetype, buf: await part.toBuffer() });
        else opts[part.fieldname] = part.value;
      }
      if (!files.length) throw badRequest('No file in the upload');
      const agent = await agentContact(db, opts.agent_contact_id || null, accessOf(req));
      for (const f of files) {
        const text = await textOf(f);
        const attId = newId();
        const key = path.join('statement', `${attId}-${f.filename}`);
        const where = await storage.save({ id: attId, record_type: 'statement', record_id: 'pending', filename: f.filename, mime: f.mime || 'application/pdf', storage_key: key }, f.buf);
        await db.query(
          `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id)
           VALUES ($1, 'statement', 'pending', $2, $3, $4, $5, $6, '{agent-statement}', $7)`,
          [attId, f.filename, f.mime || 'application/pdf', f.buf.length, where.storage, key, where.drive_file_id],
        );
        const detail = await createStatement(db, {
          text, filename: f.filename, attachment_id: attId, agent_contact_id: agent,
          received_on: opts.received_on || undefined, parser: parserOf(opts.parser), ai, fetchImpl, actor,
        });
        await db.query('UPDATE attachments SET record_id = $2 WHERE id = $1', [attId, detail.statement.id]);
        created.push(detail);
      }
    } else {
      const body = req.body || {};
      if (!body.text) throw badRequest('Send a file as multipart, or JSON with "text"');
      created.push(await createStatement(db, {
        text: String(body.text), filename: body.filename || null, agent_contact_id: body.agent_contact_id || opts.agent_contact_id || null,
        received_on: body.received_on || undefined, parser: parserOf(body.parser || opts.parser), ai, fetchImpl, actor,
      }));
    }
    reply.code(201);
    return created.length === 1 ? created[0] : created;
  });

  app.get('/api/statements/:id', async (req) => statementDetail(db, req.params.id));

  app.get('/api/statements/:id/file', async (req, reply) => {
    const { statement } = await getStatement(db, req.params.id);
    const att = statement.attachment_id && (await db.query('SELECT * FROM attachments WHERE id = $1', [statement.attachment_id])).rows[0];
    if (!att) throw notFound('No file stored for this statement');
    fileHeaders(reply, att.mime || 'application/pdf', att.filename);
    return reply.send(createReadStream(await storage.localFile(att)));
  });

  app.patch('/api/statements/:id', async (req) => updateStatement(db, req.params.id, req.body, { actor: actorOf(req) }));
  app.post('/api/statements/:id/lines', async (req, reply) => {
    reply.code(201);
    return upsertLine(db, req.params.id, null, req.body, { actor: actorOf(req) });
  });
  app.patch('/api/statements/:id/lines/:lineId', async (req) =>
    upsertLine(db, req.params.id, req.params.lineId, req.body, { actor: actorOf(req) }));
  app.delete('/api/statements/:id/lines/:lineId', async (req) =>
    deleteLine(db, req.params.id, req.params.lineId, { actor: actorOf(req) }));
  app.post('/api/statements/:id/reparse', async (req) =>
    reparseStatement(db, req.params.id, { parser: parserOf(req.body?.parser), ai, fetchImpl, actor: actorOf(req) }));
  app.post('/api/statements/:id/post', async (req) => {
    const out = await postStatement(db, req.params.id, { force: Boolean(req.body?.force), actor: actorOf(req) });
    // Anything worth asking the agent shows on Today at once. The statement is posted either way.
    await scanAgents(db).catch((err) => req.log.error(err));
    return out;
  });
  app.delete('/api/statements/:id', async (req) => {
    const statement = await deleteStatement(db, req.params.id, { actor: actorOf(req) });
    const att = statement.attachment_id && (await db.query('DELETE FROM attachments WHERE id = $1 RETURNING *', [statement.attachment_id])).rows[0];
    if (att) await storage.remove(att);
    return statement;
  });
}
