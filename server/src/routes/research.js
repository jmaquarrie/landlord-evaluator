import { forbidden, requireOwner } from '../domain/access.js';
import { researchWorker, saveSearch, searchOverview } from '../domain/research.js';
import { inbox, researchSummary, reviewCandidate } from '../domain/researchInbox.js';
import { RESEARCH_RESOURCES } from '../domain/resources.js';

function owner(req, resource, writing = false) {
  if (RESEARCH_RESOURCES[resource]?.scope !== 'owner') throw forbidden();
  requireOwner(req.access);
  if (writing && req.access.automation) throw forbidden('Sign in as the owner to manage research and review listings.');
  return req.access;
}

export default async function researchRoutes(app, { db, fetchImpl = fetch, env = process.env, runScheduled = false }) {
  const worker = researchWorker(db, { fetchImpl, env, logger: app.log });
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
    const state = req.query.summary === 'true' ? await researchSummary(db) : await searchOverview(db);
    return { ...state, schedulerEnabled: runScheduled };
  });
  const save = async (req, reply) => {
    const access = owner(req, 'searches', true);
    const { job, stopped } = await saveSearch(db, req.params.id, req.body || {}, access.actor, env);
    if (stopped) worker.cancel(stopped);
    if (!req.params.id) reply.code(201);
    return job;
  };
  app.post('/api/research/searches', save);
  app.patch('/api/research/searches/:id', save);
  app.post('/api/research/searches/:id/run', async (req, reply) => {
    const access = owner(req, 'runs', true);
    const run = await worker.start(req.params.id, access.actor, req.body?.retryRun);
    reply.code(202);
    return run;
  });
  app.get('/api/research/inbox', async (req) => {
    owner(req, 'inbox');
    return inbox(db, req.query);
  });
  app.patch('/api/research/inbox/:id', async (req) => {
    const access = owner(req, 'inbox', true);
    return reviewCandidate(db, req.params.id, req.body || {}, access);
  });
}
