// Letting agent watchdog (domain/agentWatch.js). Owner only: statements cover every entity at once.
//   GET   /api/agent-watch                  questions for each agent, after a fresh check
//   PATCH /api/agent-watch/:id              { status: 'dismissed' | 'sorted' | 'open' }
//   POST  /api/agent-watch/draft            { ids } one email with those questions, for approval
//   PUT   /api/agent-watch/terms/:contactId { fee_percent } the fee agreed with this agent, including VAT
import { requireOwner } from '../domain/access.js';
import { agentWatch, decideFinding, draftQuestions, saveAgentTerms, scanAgents } from '../domain/agentWatch.js';
import { sentBy } from '../domain/sendGate.js';
import { accessOf, actorOf } from './records.js';

export default async function agentWatchRoutes(app, { db, notify = null, timer = false }) {
  if (timer) {
    const run = () => scanAgents(db).catch((err) => app.log.error(err));
    const every = setInterval(run, 3 * 3600000);
    every.unref();
    run();
    app.addHook('onClose', () => clearInterval(every));
  }
  app.addHook('preHandler', async (req) => requireOwner(accessOf(req)));
  app.get('/api/agent-watch', async () => { await scanAgents(db); return agentWatch(db); });
  app.patch('/api/agent-watch/:id', (req) => decideFinding(db, req.params.id, req.body?.status, { actor: actorOf(req) }));
  app.post('/api/agent-watch/draft', (req) => draftQuestions(db, req.body?.ids, { actor: actorOf(req), notify, by: sentBy(accessOf(req), 'direct_agents') }));
  app.put('/api/agent-watch/terms/:contactId', (req) => saveAgentTerms(db, req.params.contactId, req.body || {}, { actor: actorOf(req) }));
}
