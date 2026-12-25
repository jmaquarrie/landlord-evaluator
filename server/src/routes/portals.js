// Magic-link portal routes: owner management (/api/portals) + public upload endpoints (/portal/*).
import { requireOwner } from '../domain/access.js';
import {
  createPortalLink,
  listPortalLinks,
  renderPortalHtml,
  resolvePortalToken,
  revokePortalLink,
  submitPortalLink,
} from '../domain/portals.js';
import { accessOf, actorOf } from './records.js';

const RATE_WINDOW_MS = 60000;
const RATE_MAX = 20;
const hits = new Map();

function rateOk(ip) {
  const now = Date.now();
  const key = String(ip || 'unknown');
  const prev = (hits.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX) return false;
  prev.push(now);
  hits.set(key, prev);
  if (hits.size > 2000) {
    for (const [k, list] of hits) {
      if (!list.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k);
    }
  }
  return true;
}

function setPortalHeaders(reply) {
  reply.header('x-frame-options', 'DENY');
  reply.header('referrer-policy', 'no-referrer');
  reply.header('x-content-type-options', 'nosniff');
  reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  reply.header('cache-control', 'no-store');
}

export default async function portalRoutes(app, { db, storage, env = process.env, fetchImpl = fetch }) {
  app.get('/api/portals', async (req) => {
    requireOwner(accessOf(req));
    return listPortalLinks(db, {
      propertyId: req.query?.property_id || null,
      projectId: req.query?.project_id || null,
      activeOnly: req.query?.active === 'true',
    });
  });

  app.post('/api/portals', async (req, reply) => {
    requireOwner(accessOf(req));
    const link = await createPortalLink(db, req.body || {}, { actor: actorOf(req), env });
    reply.code(201);
    return link;
  });

  app.delete('/api/portals/:id', async (req) => {
    requireOwner(accessOf(req));
    return revokePortalLink(db, req.params.id, { actor: actorOf(req) });
  });

  // Public HTTPS endpoints (bypassed in Cloudflare Access, protected by 256-bit token + rate limit).
  app.get('/portal/:token', async (req, reply) => {
    setPortalHeaders(reply);
    if (!rateOk(req.ip)) return reply.code(429).type('text/html').send(renderPortalHtml(null, { error: 'Too many requests. Please wait a minute and try again.' }));
    const portal = await resolvePortalToken(db, req.params.token);
    if (!portal) return reply.code(404).type('text/html').send(renderPortalHtml(null));
    return reply.type('text/html').send(renderPortalHtml(portal, { token: req.params.token }));
  });

  app.post('/portal/:token/submit', async (req, reply) => {
    setPortalHeaders(reply);
    if (!rateOk(req.ip)) return reply.code(429).type('text/html').send(renderPortalHtml(null, { error: 'Too many requests. Please wait a minute and try again.' }));
    const portal = await resolvePortalToken(db, req.params.token);
    if (!portal) return reply.code(404).type('text/html').send(renderPortalHtml(null));
    const fields = {};
    const files = [];
    try {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          const buf = await part.toBuffer();
          if (buf.length) files.push({ filename: part.filename, mime: part.mimetype, buf });
        } else {
          fields[part.fieldname] = String(part.value || '');
        }
      }
      await submitPortalLink(db, req.params.token, { fields, files }, { storage, env, fetchImpl });
      return reply.type('text/html').send(renderPortalHtml(portal, { submitted: true }));
    } catch (err) {
      const status = err?.status && err.status >= 400 && err.status < 500 ? err.status : 400;
      return reply.code(status).type('text/html').send(renderPortalHtml(portal, { token: req.params.token, error: err?.message || 'Could not submit your update.' }));
    }
  });
}
