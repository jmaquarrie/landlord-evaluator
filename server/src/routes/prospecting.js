// Prospecting: listing intake, rent comparables, morning digest, follow-ups, which entity should buy.
//   POST /api/intake/listings   { email: {subject, text, html} } or { listings: [...] }   owner / automation token
//   POST /api/intake/rents      { email: {...} } or { rents: [...] }
//   GET  /api/rent-estimate?postcode=&beds=
//   GET  /api/digest?since=&all=true      JSON;  GET /api/digest.txt  plain text for n8n to send
//   GET  /api/follow-ups?within=7
//   GET  /api/deals/:id/which-entity    POST /api/which-entity { deal }
import { badRequest, notFound } from '../domain/errors.js';
import { requireOwner } from '../domain/access.js';
import { ingestListings, ingestRents, parseAlertEmail, rentEstimate } from '../domain/listings.js';
import { digest, digestText, followUps, whichEntity } from '../domain/prospecting.js';
import { accessOf, actorOf } from './records.js';

function emailOf(body) {
  const e = body?.email;
  if (!e || typeof e !== 'object') return null;
  return { subject: String(e.subject || '').slice(0, 500), text: String(e.text || '').slice(0, 500000), html: String(e.html || '').slice(0, 2000000) };
}

export default async function prospectingRoutes(app, { db }) {
  app.post('/api/intake/listings', async (req) => {
    requireOwner(accessOf(req));
    const email = emailOf(req.body);
    const listings = email ? parseAlertEmail(email, { kind: 'sale' }) : req.body?.listings;
    if (!Array.isArray(listings)) throw badRequest('Send { email: { subject, text, html } } or { listings: [...] }');
    const r = await ingestListings(db, listings, { actor: actorOf(req) });
    return { found: listings.length, ...r, ...(email && !listings.length ? { message: 'No Rightmove, Zoopla or OnTheMarket listing links found in this email' } : {}) };
  });

  app.post('/api/intake/rents', async (req) => {
    requireOwner(accessOf(req));
    const email = emailOf(req.body);
    const rents = email ? parseAlertEmail(email, { kind: 'rent' }) : req.body?.rents;
    if (!Array.isArray(rents)) throw badRequest('Send { email: { subject, text, html } } or { rents: [...] }');
    const r = await ingestRents(db, rents, { actor: actorOf(req), source: email ? 'email' : 'portal' });
    return { found: rents.length, ...r };
  });

  app.get('/api/rent-estimate', async (req) => {
    requireOwner(accessOf(req));
    if (!req.query.postcode) throw badRequest('postcode is required');
    const beds = req.query.beds !== undefined && req.query.beds !== '' ? Number(req.query.beds) : null;
    return (await rentEstimate(db, { postcode: String(req.query.postcode), beds })) || { median: null, count: 0 };
  });

  const sinceOf = (q) => {
    if (!q.since) return null;
    const d = new Date(String(q.since));
    if (Number.isNaN(d.getTime())) throw badRequest('since must be a date or time');
    return d.toISOString();
  };
  app.get('/api/digest', async (req) => {
    requireOwner(accessOf(req));
    return digest(db, { since: sinceOf(req.query), all: req.query.all === 'true' });
  });
  app.get('/api/digest.txt', async (req, reply) => {
    requireOwner(accessOf(req));
    const d = await digest(db, { since: sinceOf(req.query), all: req.query.all === 'true' });
    reply.header('content-type', 'text/plain; charset=utf-8');
    return digestText(d, String(req.query.base || process.env.PUBLIC_URL || '').replace(/\/$/, '') + '/');
  });

  app.get('/api/follow-ups', async (req) => {
    accessOf(req);
    const within = Math.min(90, Math.max(0, Number(req.query.within ?? 7) || 0));
    return followUps(db, { withinDays: within });
  });

  app.get('/api/deals/:id/which-entity', async (req) => {
    requireOwner(accessOf(req));
    const row = (await db.query('SELECT id, stage, data FROM deals WHERE id = $1', [req.params.id])).rows[0];
    if (!row) throw notFound('Deal not found');
    const deal = { ...row.data, id: row.id, stage: row.stage };
    if (!(Number(deal.arv) > 0) || !(Number(deal.rent) > 0)) throw badRequest('Add the end value (ARV) and rent to the deal first');
    return whichEntity(db, deal);
  });

  // Same, for the deal as the browser has it now (unsaved edits included).
  app.post('/api/which-entity', async (req) => {
    requireOwner(accessOf(req));
    const deal = req.body?.deal;
    if (!deal || typeof deal !== 'object') throw badRequest('Send { deal }');
    if (!(Number(deal.arv) > 0) || !(Number(deal.rent) > 0)) throw badRequest('Add the end value (ARV) and rent to the deal first');
    return whichEntity(db, deal);
  });
}
