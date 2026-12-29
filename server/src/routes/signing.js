// Authenticated management routes and public token-verified routes for built-in e-signatures.
import { sentBy } from '../domain/sendGate.js';
import { accessOf, actorOf } from './records.js';
import { urlFor } from '../domain/publicUrl.js';
import { fileHeaders } from '../domain/webSafety.js';
import {
  completePublicSigning,
  createSigningRequest,
  getPublicSigning,
  getPublicSigningCertificate,
  getPublicSigningFile,
  listSigningRequests,
  revokeSigningRequest,
} from '../domain/signing.js';

export default async function signingRoutes(app, { db, storage, notify = null, env = process.env }) {
  app.get('/api/signing', async (req) => {
    const q = req.query || {};
    return listSigningRequests(db, {
      entityId: q.entity_id || null,
      recordType: q.record_type || null,
      recordId: q.record_id || null,
    }, { access: accessOf(req) });
  });

  app.post('/api/signing', async (req, reply) => {
    const created = await createSigningRequest(db, storage, req.body || {}, {
      actor: actorOf(req),
      access: accessOf(req),
      notify, by: sentBy(accessOf(req), 'direct_signing'),
      address: urlFor(db, env, req),
    });
    reply.code(201);
    return created;
  });

  app.post('/api/signing/:id/revoke', async (req) => {
    return revokeSigningRequest(db, req.params.id, { actor: actorOf(req), access: accessOf(req) });
  });

  // Public signing endpoints (guarded by SHA-256 hashed 256-bit token, expiry, and revocation).
  app.get('/api/public/sign/:token', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return getPublicSigning(db, req.params.token);
  });

  app.get('/api/public/sign/:token/file', async (req, reply) => {
    const { buffer, filename, mime } = await getPublicSigningFile(db, storage, req.params.token);
    reply.header('cache-control', 'no-store');
    fileHeaders(reply, mime, filename);
    return reply.send(buffer);
  });

  app.post('/api/public/sign/:token', async (req) => {
    return completePublicSigning(db, storage, req.params.token, req.body || {}, {
      ip: req.ip || req.headers['x-forwarded-for'] || null,
      userAgent: req.headers['user-agent'] || null,
    });
  });

  app.get('/api/public/sign/:token/certificate', async (req, reply) => {
    const { buffer, filename, mime } = await getPublicSigningCertificate(db, storage, req.params.token);
    reply
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${String(filename).replace(/["\r\n]/g, '_')}"`)
      .type(mime);
    return reply.send(buffer);
  });
}
