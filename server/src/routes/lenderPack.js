// Lender pack: figures, documents and what is missing, for one owner (entity). Owner only, because it
// gathers ID, tax papers and bank statements. Members keep the figures: /api/reports/lender-pack.
//   GET  /api/lender-pack?entity_id=&property_id=&at=                              the checklist
//   POST /api/lender-pack/files { entity_id, property_id?, key, file_id, remove? }  use a file for a request
//   POST /api/lender-pack/files { ..., periods: ['2026-11'] or ['2026/27'] }        the months or tax years it covers
//   POST /api/lender-pack/download { entity_id, property_id?, at?, files: [id] }    one zip
// Nothing is sent to anyone: the owner downloads it and sends it.
import { requireOwner } from '../domain/access.js';
import { badRequest } from '../domain/errors.js';
import { today } from '../domain/ids.js';
import { buildPack, downloadPack, markFile } from '../domain/lenderPack.js';
import { accessOf, actorOf } from './records.js';

const day = (v) => {
  const s = String(v || today());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw badRequest('at must be a date, YYYY-MM-DD');
  return s;
};
const scope = (from) => {
  if (!from?.entity_id) throw badRequest('Choose an owner');
  return { entityId: String(from.entity_id), propertyId: from.property_id ? String(from.property_id) : null };
};

export default async function lenderPackRoutes(app, { db, storage }) {
  app.get('/api/lender-pack', async (req) => {
    requireOwner(accessOf(req));
    return buildPack(db, { ...scope(req.query), on: day(req.query.at) });
  });
  app.post('/api/lender-pack/files', async (req) => {
    requireOwner(accessOf(req));
    if (req.body?.periods !== undefined && !Array.isArray(req.body.periods)) throw badRequest('periods must be a list');
    return markFile(db, { ...scope(req.body), key: String(req.body.key || ''), fileId: String(req.body.file_id || ''), remove: req.body.remove === true, periods: req.body.periods?.map(String).slice(0, 40) || null, actor: actorOf(req) });
  });
  app.post('/api/lender-pack/download', async (req, reply) => {
    requireOwner(accessOf(req));
    if (!Array.isArray(req.body?.files)) throw badRequest('files must be a list');
    const { data, name } = await downloadPack(db, storage, { ...scope(req.body), on: day(req.body.at), files: req.body.files.map(String).slice(0, 500), actor: actorOf(req) });
    reply.header('content-type', 'application/zip');
    reply.header('content-disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    return reply.send(data);
  });
}
