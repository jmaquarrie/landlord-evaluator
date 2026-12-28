// Authenticated management routes and public token-verified routes for revocable broker/JV pack share links.
import { accessOf, actorOf } from './records.js';
import {
  createShareLink,
  getPublicSharePayload,
  getPublicSharePdf,
  listShareLinks,
  revokeShareLink,
} from '../domain/shareLinks.js';

export default async function shareLinkRoutes(app, { db }) {
  app.get('/api/share-links', async (req) => {
    const q = req.query || {};
    return listShareLinks(db, {
      entityId: q.entity_id || null,
      kind: q.kind || null,
      recordId: q.record_id || null,
    }, { access: accessOf(req) });
  });

  app.post('/api/share-links', async (req, reply) => {
    const created = await createShareLink(db, req.body || {}, {
      actor: actorOf(req),
      access: accessOf(req),
    });
    reply.code(201);
    return created;
  });

  app.post('/api/share-links/:id/revoke', async (req) => {
    return revokeShareLink(db, req.params.id, { actor: actorOf(req), access: accessOf(req) });
  });

  // Public share endpoints (guarded by SHA-256 hashed 256-bit token, optional passcode, expiry, revocation).
  app.get('/api/public/share/:token', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const out = await getPublicSharePayload(db, req.params.token, '');
    if (out.requiresPasscode) return reply.code(403).send(out);
    return out;
  });

  app.post('/api/public/share/:token/unlock', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const out = await getPublicSharePayload(db, req.params.token, req.body?.passcode || '');
    if (out.requiresPasscode) return reply.code(403).send({ ...out, error: 'Incorrect passcode.' });
    return out;
  });

  app.get('/api/public/share/:token/pdf', async (req, reply) => {
    const passcode = String(req.headers['x-share-passcode'] || '');
    const { buffer, filename } = await getPublicSharePdf(db, req.params.token, passcode);
    reply
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${filename}"`)
      .type('application/pdf');
    return reply.send(buffer);
  });
}
