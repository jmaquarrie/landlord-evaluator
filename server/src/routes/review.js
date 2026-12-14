// Learning and outreach: refurb prices from past projects, project reviews, incorporation check,
// vendor outreach letters.
//   GET  /api/refurb/history                 your £/m², overrun against plan, price per line item (owner)
//   GET  /api/projects/:id/review            planned (deal) vs actual for a project
//   GET  /api/reports/incorporation          personal vs company per personally held property (owner)
//   GET  /api/outreach/summary               campaigns with counts (owner)
//   POST /api/outreach/:id/targets           { text } pasted addresses, or { dealIds }
//   GET  /api/outreach/:id/letters           letters due, filled in, for printing
//   POST /api/outreach/:id/sent              { targetIds } after posting them
//   POST /api/outreach/targets/:id/deal      owner replied: make a deal and a vendor contact
//   GET  /api/outreach/default-letter
import { badRequest } from '../domain/errors.js';
import { requireOwner } from '../domain/access.js';
import { getRecord } from '../domain/records.js';
import { projectReview, refurbHistory } from '../domain/review.js';
import { incorporationCheck } from '../domain/incorporation.js';
import { DEFAULT_LETTER, addTargets, campaignSummary, lettersDue, markSent, parseTargets, targetToDeal, targetsFromDeals } from '../domain/outreach.js';
import { accessOf, actorOf } from './records.js';

export default async function reviewRoutes(app, { db }) {
  const owner = (req) => requireOwner(accessOf(req));

  app.get('/api/refurb/history', async (req) => {
    owner(req);
    return refurbHistory(db);
  });
  app.get('/api/projects/:id/review', async (req) => {
    const project = await getRecord(db, 'projects', req.params.id, { access: accessOf(req) });
    return projectReview(db, project.id);
  });
  app.get('/api/reports/incorporation', async (req) => {
    owner(req);
    return incorporationCheck(db);
  });

  app.get('/api/outreach/summary', async (req) => {
    owner(req);
    return campaignSummary(db);
  });
  app.get('/api/outreach/default-letter', async (req) => {
    owner(req);
    return { letter: DEFAULT_LETTER };
  });
  app.post('/api/outreach/:id/targets', async (req) => {
    owner(req);
    const body = req.body || {};
    const targets = body.dealIds ? await targetsFromDeals(db, body.dealIds) : parseTargets(body.text);
    if (!targets.length) throw badRequest('No addresses found: one per line, with the postcode');
    return addTargets(db, req.params.id, targets, { actor: actorOf(req) });
  });
  app.get('/api/outreach/:id/letters', async (req) => {
    owner(req);
    return lettersDue(db, req.params.id);
  });
  app.post('/api/outreach/:id/sent', async (req) => {
    owner(req);
    const ids = req.body?.targetIds;
    if (!Array.isArray(ids) || !ids.length) throw badRequest('targetIds must be a list');
    return markSent(db, req.params.id, ids, { actor: actorOf(req) });
  });
  app.post('/api/outreach/targets/:id/deal', async (req) => {
    owner(req);
    return targetToDeal(db, req.params.id, { actor: actorOf(req) });
  });
}
