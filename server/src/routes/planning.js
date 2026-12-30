// Planning: goals and pace, sell vs hold, licensing/Article 4 flags, calendar feed.
//   GET  /api/goals/progress                    goals with current value, expected, on pace, projected date
//   GET  /api/metrics?entity_id=                current value of each goal metric
//   GET  /api/properties/:id/sell-vs-hold?years=&houseGrowthPercent=&...
//   GET  /api/properties/:id/advice?years=&newRate=   what to do with it, and what would change that (owner)
//   GET  /api/advice?entity_id=                 the same in a line for each property (owner)
//   GET  /api/area-flags?postcode=              licensing and Article 4 rules matching a postcode
//   GET  /api/calendar/link   POST /api/calendar/rotate   (owner)
//   GET  /api/calendar/feed/:token.ics          public, the token is the secret
import { calendarJobs } from '../domain/calendarJobs.js';
import { badRequest, notFound } from '../domain/errors.js';
import { requireOwner } from '../domain/access.js';
import { portfolioAdvice, propertyAdvice } from '../domain/advice.js';
import { goalProgress, metrics, sellVsHold } from '../domain/planning.js';
import { calendarEvents, calendarToken, pushCalendarSync, syncInboundCalendars, toIcs, tokenMatches } from '../domain/calendar.js';
import { setting } from '../domain/settings.js';
import { areasAt } from '../domain/licences.js';
import { urlFor } from '../domain/publicUrl.js';
import { accessOf, actorOf } from './records.js';

export default async function planningRoutes(app, { db, fetchImpl = fetch }) {
  app.get('/api/goals/progress', async (req) => {
    requireOwner(accessOf(req));
    return goalProgress(db);
  });
  app.get('/api/metrics', async (req) => {
    requireOwner(accessOf(req));
    return metrics(db, { entityId: req.query.entity_id || null });
  });

  app.get('/api/properties/:id/sell-vs-hold', async (req) => {
    requireOwner(accessOf(req));
    const overrides = {};
    for (const k of ['years', 'sellingCostPercent', 'houseGrowthPercent', 'rentGrowthPercent', 'alternativeReturnPercent']) {
      if (req.query[k] !== undefined && req.query[k] !== '') {
        const v = Number(req.query[k]);
        if (!Number.isFinite(v) || v < -50 || v > 100) throw badRequest(`${k} must be a sensible number`);
        overrides[k] = v;
      }
    }
    const r = await sellVsHold(db, req.params.id, { overrides });
    if (!r) throw notFound('Property not found');
    return r;
  });

  app.get('/api/properties/:id/advice', async (req) => {
    requireOwner(accessOf(req));
    const between = (k, lo, hi) => {
      if (req.query[k] === undefined || req.query[k] === '') return null;
      const v = Number(req.query[k]);
      if (!Number.isFinite(v) || v < lo || v > hi) throw badRequest(`${k} must be from ${lo} to ${hi}`);
      return v;
    };
    const r = await propertyAdvice(db, req.params.id, { years: between('years', 1, 30), newRate: between('newRate', 0.1, 25) });
    if (!r) throw notFound('Property not found');
    return r;
  });
  app.get('/api/advice', async (req) => {
    requireOwner(accessOf(req));
    return portfolioAdvice(db, { entityIds: req.query.entity_id ? [String(req.query.entity_id)] : null });
  });

  app.get('/api/area-flags', async (req) => {
    accessOf(req);
    return (await areasAt(db, String(req.query.postcode || ''), (await setting(db, 'area_rules')) || [], { fetchImpl })).flags;
  });

  app.get('/api/calendar/link', async (req) => {
    requireOwner(accessOf(req));
    const token = await calendarToken(db);
    return { url: `${urlFor(db, process.env, req)}/api/calendar/feed/${token}.ics`, events: (await calendarEvents(db)).length };
  });
  app.post('/api/calendar/rotate', async (req) => {
    requireOwner(accessOf(req));
    const token = await calendarToken(db, { rotate: true });
    return { url: `${urlFor(db, process.env, req)}/api/calendar/feed/${token}.ics` };
  });
  app.get('/api/calendar/feed/:file', async (req, reply) => {
    const token = String(req.params.file).replace(/\.ics$/, '');
    if (!(await tokenMatches(db, token))) throw notFound();
    reply.header('content-type', 'text/calendar; charset=utf-8');
    reply.header('cache-control', 'private, max-age=900');
    return toIcs(await calendarEvents(db, { baseUrl: urlFor(db, process.env, req) }));
  });
  const jobs = calendarJobs();
  app.get('/api/calendar/sync-status/:id', async (req, reply) => {
    requireOwner(accessOf(req));
    reply.header('Cache-Control', 'no-store');
    return jobs.status(req.params.id);
  });
  app.post('/api/calendar/sync-inbound', async (req) => {
    requireOwner(accessOf(req));
    const actor = actorOf(req);
    const run = () => syncInboundCalendars(db, { fetchImpl, actor });
    return req.body?.background === true ? jobs.start('inbound', run) : run();
  });
  app.post('/api/calendar/sync-outbound', async (req) => {
    requireOwner(accessOf(req));
    const cfg = (await setting(db, 'calendar_sync')) || {};
    const manual = req.body?.manual === true;
    if ((!cfg.enabled && !manual) || !String(cfg.webhookUrl || '').trim()) {
      return { ok: false, skipped: true, reason: 'Calendar outbound sync is disabled or missing webhook URL.' };
    }
    const options = {
      webhookUrl: cfg.webhookUrl,
      baseUrl: urlFor(db, process.env, req),
      days: req.body?.days ? Number(req.body.days) : 90,
      fetchImpl,
      actor: actorOf(req),
    };
    const run = async () => {
      // Edits may have waited behind another snapshot. Respect a changed destination or switch.
      if (req.body?.changed === true) {
        const latest = await setting(db, 'calendar_sync');
        if (!latest?.enabled || latest.webhookUrl !== options.webhookUrl) {
          return { ok: false, skipped: true, reason: 'Calendar settings changed. Check the destination before syncing.' };
        }
      }
      return pushCalendarSync(db, options);
    };
    return req.body?.background === true ? jobs.start('outbound:' + options.days + ':' + cfg.webhookUrl, run, { changed: req.body.changed === true }) : run();
  });
}
