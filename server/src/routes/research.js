import { can } from '../domain/areaRules.js';
import { saveTemplate, templates, resolveSearch } from '../domain/searchTemplates.js';
import { resolveAiForFunction } from '../domain/hermes.js';
import { chatJson } from '../domain/ai.js';
import { badRequest } from '../domain/errors.js';
import { createReadStream } from 'node:fs';
import { fileHeaders } from '../domain/webSafety.js';
import { forbidden, requireOwner } from '../domain/access.js';
import { researchWorker, runLog, saveSearch, searchOverview } from '../domain/research.js';
import {
  blacklistPostcodePrefix,
  candidatePhotoPath,
  dismissAllCandidates,
  inbox,
  removeBlacklistedPostcode,
  researchSummary,
  reviewCandidate,
  undoDismissBatch,
} from '../domain/researchInbox.js';
import { RESEARCH_RESOURCES } from '../domain/resources.js';

function owner(req, resource, writing = false) {
  if (RESEARCH_RESOURCES[resource]?.scope !== 'owner') throw forbidden();
  requireOwner(req.access);
  if (writing && req.access.automation) throw forbidden('Sign in as the owner to manage research and review listings.');
  return req.access;
}

export default async function researchRoutes(
  app,
  { db, askAi, fetchImpl = fetch, env = process.env, runScheduled = false, attachmentsDir },
) {
  const opts = { attachmentsDir, env };
  const worker = researchWorker(db, { fetchImpl, env, logger: app.log, attachmentsDir });
  let timer;
  if (runScheduled) {
    const check = () => worker.tick().catch((e) => app.log.error(e));
    app.addHook('onReady', async () => {
      timer = setInterval(check, 30000);
      timer.unref();
      check();
    });
  }
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await worker.close();
  });

  app.get('/api/research', async (req) => {
    owner(req, 'searches');
    owner(req, 'runs');
    owner(req, 'inbox');
    const state = req.query.summary === 'true' ? await researchSummary(db, opts) : await searchOverview(db);
    return { ...state, schedulerEnabled: runScheduled };
  });
  app.post('/api/research/templates', (req) => saveTemplate(db, req.body || {}, owner(req, 'searches', true).actor));
  app.post('/api/research/preview', async (req) => {
    owner(req, 'searches', true);
    return resolveSearch(req.body || {}, await templates(db), { preview: true });
  });
  app.post('/api/research/draft', async (req) => {
    const { actor } = owner(req, 'searches', true);
    const ai = await resolveAiForFunction(db, 'research', { fallbackAi: askAi, env });
    if (!ai) throw badRequest('Set a research agent in AI settings first.');
    const names = (await templates(db)).map((t) => t.name);
    return chatJson({
      db,
      ai,
      actor,
      fetchImpl,
      job: 'research_draft',
      maxTokens: 600,
      system:
        'Draft UK property filters. Return only JSON {name,location,postcode,keywords,instructions,intervalMinutes,templates,rules}. Only include requested fields. Never invent a postcode. templates is a list of matching supplied names. rules keys beds,baths,askingPrice,distance (miles),daysOnMarket take {min,max} numbers. propertyType takes {values: string[]}. No external actions.',
      user: JSON.stringify({ names, request: String(req.body?.text || '').slice(0, 1500) }),
    });
  });
  const save = async (req, reply) => {
    const access = owner(req, 'searches', true);
    if (req.body?.config?.recipeId && !can(access, 'recipes')) throw forbidden();
    const { job, stopped } = await saveSearch(db, req.params.id, req.body || {}, access.actor, env);
    if (stopped) worker.cancel(stopped);
    if (!req.params.id) reply.code(201);
    return job;
  };
  app.post('/api/research/searches', save);
  app.patch('/api/research/searches/:id', save);
  app.post('/api/research/searches/:id/run', async (req, reply) => {
    const access = owner(req, 'runs', true);
    const run = await worker.start(req.params.id, access.actor, req.body?.retryRun, req.body?.extendTimeout === true);
    reply.code(202);
    return run;
  });
  app.get('/api/research/runs/:id/log', async (req) => {
    owner(req, 'runs');
    return runLog(db, req.params.id);
  });
  app.get('/api/research/inbox', async (req) => {
    owner(req, 'inbox');
    return inbox(db, req.query, opts);
  });
  app.get('/api/research/inbox/:id/photo/:filename', async (req, reply) => {
    owner(req, 'inbox');
    const { filePath, mime } = await candidatePhotoPath(db, req.params.id, req.params.filename, opts);
    fileHeaders(reply, mime, req.params.filename);
    reply.header('cache-control', 'private, max-age=3600');
    return reply.send(createReadStream(filePath));
  });
  app.post('/api/research/inbox/dismiss-all', async (req) => {
    const access = owner(req, 'inbox', true);
    return dismissAllCandidates(db, req.body || {}, access, opts);
  });
  app.post('/api/research/inbox/undo-dismiss', async (req) => {
    const access = owner(req, 'inbox', true);
    return undoDismissBatch(db, req.body || {}, access, opts);
  });
  app.patch('/api/research/inbox/:id', async (req) => {
    const access = owner(req, 'inbox', true);
    return reviewCandidate(db, req.params.id, req.body || {}, access, opts);
  });
  app.post('/api/research/blacklist', async (req) => {
    const access = owner(req, 'inbox', true);
    return blacklistPostcodePrefix(db, req.body || {}, access, opts);
  });
  app.delete('/api/research/blacklist/:prefix', async (req) => {
    const access = owner(req, 'inbox', true);
    return removeBlacklistedPostcode(db, req.params.prefix, access);
  });
}
