import { requireOwner } from '../domain/access.js';
import { askStrategy, changePlan, deletePlan, keepCurrent, savePlan, strategy } from '../domain/strategy.js';
import { accessOf, actorOf } from './records.js';

// The plan covers every owner's homes, so members, who see only some owners, don't have it.
export default async function strategyRoutes(app, { db, env, fetchImpl }) {
  const who = (req) => { const access = accessOf(req); requireOwner(access); return { access, actor: actorOf(req) }; };
  app.get('/api/strategy', (req) => strategy(db, { ...who(req), env }));
  app.put('/api/strategy/current', (req) => keepCurrent(db, req.body?.plan, { ...who(req), revision: req.body?.revision }));
  app.post('/api/strategy/plans', async (req, reply) => { const by = who(req); reply.code(201); return savePlan(db, req.body || {}, by); });
  app.put('/api/strategy/plans/:id', (req) => changePlan(db, req.params.id, req.body || {}, who(req)));
  app.delete('/api/strategy/plans/:id', (req) => deletePlan(db, req.params.id, who(req)));
  app.post('/api/strategy/ask', (req) => { const { actor } = who(req); return askStrategy(db, req.body || {}, { env, fetchImpl, actor }); });
}
