// Direct Google OAuth routes for Gmail & Google Calendar, plus Pub/Sub push webhook.
import { requireOwner } from '../domain/access.js';
import {
  authorizeGoogleUrl,
  completeGoogleAuth,
  disconnectGoogleDirect,
  googleDirectStatus,
  rotatePubSubSecret,
  syncDirectCalendar,
  syncDirectGmail,
  verifyPubSubSecret,
} from '../domain/googleDirect.js';
import { accessOf, actorOf } from './records.js';

export default async function googleDirectRoutes(app, { db, env = process.env, fetchImpl = fetch, storage = null }) {
  app.get('/api/google/status', async (req) => {
    requireOwner(accessOf(req));
    return googleDirectStatus(db, env);
  });

  app.post('/api/google/connect', async (req) => {
    requireOwner(accessOf(req));
    return authorizeGoogleUrl(db, env, { scopes: req.body?.scopes || ['gmail', 'calendar'] });
  });

  app.get('/api/google/callback', async (req, reply) => {
    try {
      await completeGoogleAuth(db, env, { code: req.query?.code, state: req.query?.state }, { fetchImpl, actor: actorOf(req) || 'owner' });
      return reply.redirect('/#/settings/autopilot?google=connected');
    } catch (err) {
      return reply.redirect(`/#/settings/autopilot?google=error&message=${encodeURIComponent(err?.message || 'Connection failed')}`);
    }
  });

  app.delete('/api/google/disconnect', async (req) => {
    requireOwner(accessOf(req));
    return disconnectGoogleDirect(db, { actor: actorOf(req) });
  });

  app.post('/api/google/sync', async (req) => {
    requireOwner(accessOf(req));
    const [mail, cal] = await Promise.all([
      syncDirectGmail(db, env, { fetchImpl, storage, actor: actorOf(req) }),
      syncDirectCalendar(db, env, { fetchImpl, actor: actorOf(req) }),
    ]);
    return { ok: true, mail, cal };
  });

  app.post('/api/google/pubsub-secret', async (req) => {
    requireOwner(accessOf(req));
    return rotatePubSubSecret(db, { actor: actorOf(req) });
  });

  // Public HTTPS webhook bypassed in Cloudflare Access — verified via X-Webhook-Secret or ?token=.
  app.post('/webhooks/google/gmail', async (req, reply) => {
    const ok = await verifyPubSubSecret(req, db, env);
    if (!ok) return reply.code(401).send({ error: 'Invalid webhook secret' });
    syncDirectGmail(db, env, { fetchImpl, storage, actor: 'google-push' }).catch((err) => app.log?.warn?.(err, 'gmail push sync failed'));
    return reply.code(200).send({ ok: true });
  });
}
