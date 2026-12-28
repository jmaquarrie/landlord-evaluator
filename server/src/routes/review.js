// Learning and outreach: refurb prices from past projects, project reviews, incorporation check,
// vendor outreach letters.
//   GET  /api/review/month-so-far            the month in a few words, for Today (owner)
//   POST /api/review/month-so-far            write it again now (owner)
//   GET  /api/review/record-summary          a property, deal, contact or company in a few sentences (owner)
//   POST /api/review/record-summary/again    forget them, after the prompt changed (owner)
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
import { forbidden, requireOwner } from '../domain/access.js';
import { getRecord } from '../domain/records.js';
import {
  generateWeeklySummary,
  latestWeeklySummary,
  maybeGenerateWeeklySummary,
  projectReview,
  refurbHistory,
  upcomingLoanRenewals,
} from '../domain/review.js';
import { monthNote, rewriteMonthNote, writeMonthNote } from '../domain/monthSoFar.js';
import { forgetSummaries, recordSummary } from '../domain/recordSummary.js';
import { incorporationCheck } from '../domain/incorporation.js';
import { DEFAULT_LETTER, addTargets, campaignSummary, lettersDue, markSent, parseTargets, targetToDeal, targetsFromDeals } from '../domain/outreach.js';
import { accessOf, actorOf } from './records.js';

export default async function reviewRoutes(app, { db, fetchImpl = fetch, env = process.env, runWeeklySummary = !process.env.VITEST && env.WEEKLY_SUMMARY_WORKER !== 'off' }) {
  const owner = (req) => requireOwner(accessOf(req));

  if (runWeeklySummary) {
    let timer;
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        // One failing doesn't stop the other.
        for (const write of [writeMonthNote, maybeGenerateWeeklySummary]) await write(db, { env, fetchImpl }).catch((e) => app.log?.error?.(e));
      } finally {
        running = false;
      }
    };
    app.addHook('onReady', async () => {
      timer = setInterval(check, 5 * 60 * 1000);
      timer.unref();
      check();
    });
    app.addHook('onClose', async () => {
      clearInterval(timer);
    });
  }

  app.get('/api/review/weekly-summary', async (req) => {
    owner(req);
    return latestWeeklySummary(db, {
      scopeType: req.query?.scope_type || req.query?.scopeType || 'all',
      scopeId: req.query?.scope_id || req.query?.scopeId || '',
    });
  });
  // It counts calendar entries, recipes and opportunities as well as money, so a manager doesn't get it.
  const wholeOwner = (req) => { owner(req); if (accessOf(req).areas) throw forbidden('Only an owner can see this'); };
  app.get('/api/review/month-so-far', async (req) => {
    wholeOwner(req);
    const { entity_id: entity, property_id: property } = req.query;
    return monthNote(db, { env, fetchImpl, onError: (e) => app.log?.error?.(e), ...(property ? { scopeType: 'property', scopeId: property } : entity ? { scopeType: 'entity', scopeId: entity } : {}) });
  });
  app.post('/api/review/month-so-far', async (req) => {
    wholeOwner(req);
    const { words, by_ai, problem } = await rewriteMonthNote(db, { env, fetchImpl, actor: actorOf(req) });
    return { words, by_ai, problem };
  });
  app.get('/api/review/record-summary', async (req) => {
    wholeOwner(req);
    return recordSummary(db, String(req.query.type || ''), String(req.query.id || ''), { env, fetchImpl, access: accessOf(req), actor: actorOf(req), onError: (e) => app.log?.error?.(e) });
  });
  app.post('/api/review/record-summary/again', async (req) => {
    wholeOwner(req);
    await forgetSummaries(db);
    return { ok: true };
  });
  app.post('/api/review/weekly-summary', async (req) => {
    owner(req);
    return generateWeeklySummary(db, {
      force: req.body?.force === true,
      scopeType: req.body?.scope_type || req.body?.scopeType || req.query?.scope_type || 'all',
      scopeId: req.body?.scope_id || req.body?.scopeId || req.query?.scope_id || '',
      env,
      fetchImpl,
      actor: actorOf(req),
    });
  });
  app.get('/api/review/loan-renewals', async (req) => {
    const access = accessOf(req);
    const days = Math.min(730, Math.max(1, Number(req.query.days) || 180));
    let entityIds = req.query.entity_id ? [String(req.query.entity_id)] : null;
    if (!access.isOwner) entityIds = (entityIds || [...access.read]).filter((id) => access.read.has(id));
    if (entityIds && !entityIds.length) return [];
    return upcomingLoanRenewals(db, {
      entityIds,
      propertyId: req.query.property_id ? String(req.query.property_id) : null,
      days,
    });
  });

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
