import { forbidden, requireOwner } from '../domain/access.js';
import { ENGAGEMENT_RESOURCES } from '../domain/resources.js';
import {
  changePlan,
  createPlan,
  engagementOverview,
  generateTemplate,
  prepareMail,
  removeTemplate,
  saveTemplate,
  tickEngagement,
} from '../domain/engagement.js';
import { accessOf, actorOf } from './records.js';

export default async function engagementRoutes(app, { db, env, fetchImpl, notify, runEngagement }) {
  const owner = (req) => {
    const a = accessOf(req);
    requireOwner(a);
    if (a.automation || Object.values(ENGAGEMENT_RESOURCES).some((r) => r.scope !== 'owner'))
      throw forbidden('Sign in as the owner to manage engagement.');
    return actorOf(req);
  };
  app.get('/api/engagement', async (req) => {
    owner(req);
    return { ...(await engagementOverview(db)), schedulerEnabled: runEngagement };
  });
  app.post('/api/engagement/generate', async (req) =>
    generateTemplate(db, req.body || {}, { actor: owner(req), env, fetchImpl }),
  );
  app.post('/api/engagement/templates', async (req, reply) => {
    const out = await saveTemplate(db, req.body || {}, owner(req));
    reply.code(201);
    return out;
  });
  app.delete('/api/engagement/templates/:id', async (req) => removeTemplate(db, req.params.id, owner(req)));
  app.post('/api/engagement/plans', async (req, reply) => {
    const plan = await createPlan(db, req.body || {}, owner(req));
    reply.code(201);
    return plan;
  });
  app.patch('/api/engagement/plans/:id', async (req) => changePlan(db, req.params.id, req.body || {}, owner(req)));
  app.put('/api/engagement/plans/:id', async (req) => changePlan(db, req.params.id, req.body || {}, owner(req)));
  app.post('/api/engagement/plans/:id/prepare', async (req) =>
    prepareMail(db, req.params.id, { actor: owner(req), notify }),
  );

  if (runEngagement) {
    let timer, current;
    const tick = () => {
      if (!current)
        current = tickEngagement(db, { notify, logger: app.log })
          .catch((e) => app.log.error(e))
          .finally(() => {
            current = null;
          });
    };
    app.addHook('onReady', async () => {
      timer = setInterval(tick, 60000);
      timer.unref();
      tick();
    });
    app.addHook('onClose', async () => {
      clearInterval(timer);
      await current;
    });
  }
}
