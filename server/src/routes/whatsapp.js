// Routes for WhatsApp webhook intake (Meta Cloud API & n8n), threads, replies, and config.
import { sameSecret } from '../domain/auth.js';
import { forbidden, requireOwner } from '../domain/access.js';
import { runAppExecutor } from '../domain/executors.js';
import { sentBy } from '../domain/sendGate.js';
import { accessOf, actorOf } from './records.js';
import {
  getThread,
  getWhatsappConfig,
  ingestWhatsappMessage,
  listThreads,
  proposeWhatsappReply,
  saveWhatsappConfig,
  updateThread,
  verifyMetaSignature,
} from '../domain/whatsapp.js';

export default async function whatsappRoutes(app, { db, env = process.env, fetchImpl = fetch, notify = null }) {
  // Public Meta Cloud API webhook verification challenge.
  app.get('/api/whatsapp/webhook', async (req, reply) => {
    const mode = req.query?.['hub.mode'];
    const token = String(req.query?.['hub.verify_token'] || '');
    const challenge = String(req.query?.['hub.challenge'] || '');
    const cfg = await getWhatsappConfig(db);
    if (mode === 'subscribe' && cfg.verify_token && token && sameSecret(token, cfg.verify_token)) {
      return reply.type('text/plain').code(200).send(challenge);
    }
    return reply.code(403).send({ error: 'Verification token mismatch' });
  });

  // Public webhook intake: requires valid Meta X-Hub-Signature-256 OR configured X-Webhook-Secret.
  app.post('/api/whatsapp/webhook', async (req, reply) => {
    const cfg = await getWhatsappConfig(db);
    const metaSig = req.headers['x-hub-signature-256'];
    const secretHdr = String(req.headers['x-webhook-secret'] || '');
    const metaOk = Boolean(env.WHATSAPP_APP_SECRET && metaSig && verifyMetaSignature(req.rawBody || '', metaSig, env.WHATSAPP_APP_SECRET));
    const secretOk = Boolean(cfg.webhook_secret && secretHdr && sameSecret(secretHdr, cfg.webhook_secret));
    if (!metaOk && !secretOk) throw forbidden('Invalid or missing webhook signature');

    const result = await ingestWhatsappMessage(db, req.body || {}, { actor: metaOk ? 'whatsapp-cloud' : 'n8n-whatsapp' });
    reply.code(201);
    return { ok: true, inserted: result.inserted.length, skipped: result.skipped };
  });

  // Authenticated intake (automation token / owner) for n8n or manual logging.
  app.post('/api/whatsapp/intake', async (req, reply) => {
    requireOwner(accessOf(req));
    const result = await ingestWhatsappMessage(db, req.body || {}, { actor: actorOf(req) });
    reply.code(201);
    return { ok: true, inserted: result.inserted, skipped: result.skipped };
  });

  app.get('/api/whatsapp/threads', async (req) => {
    requireOwner(accessOf(req));
    return listThreads(db, req.query || {}, { access: accessOf(req) });
  });

  app.get('/api/whatsapp/threads/:phone', async (req) => {
    requireOwner(accessOf(req));
    return getThread(db, req.params.phone, req.query?.before || null);
  });

  app.patch('/api/whatsapp/threads/:phone', async (req) => {
    requireOwner(accessOf(req));
    return updateThread(db, req.params.phone, req.body || {}, { actor: actorOf(req) });
  });

  app.post('/api/whatsapp/reply', async (req, reply) => {
    requireOwner(accessOf(req));
    // Pressing Send is the owner's approval, unless Settings › Message approval says to ask first. An automation key's always waits.
    const approval = await proposeWhatsappReply(db, req.body || {}, { actor: actorOf(req), notify, by: sentBy(accessOf(req), 'direct_whatsapp') });
    reply.code(201);
    return approval.status === 'approved' ? runAppExecutor(db, approval, { env, fetchImpl, actor: actorOf(req) }) : approval;
  });

  app.get('/api/whatsapp/config', async (req) => {
    requireOwner(accessOf(req));
    const cfg = await getWhatsappConfig(db);
    return {
      ...cfg,
      has_access_token: Boolean(env.WHATSAPP_ACCESS_TOKEN),
      has_app_secret: Boolean(env.WHATSAPP_APP_SECRET),
    };
  });

  app.put('/api/whatsapp/config', async (req) => {
    requireOwner(accessOf(req));
    const next = await saveWhatsappConfig(db, req.body || {}, { actor: actorOf(req) });
    return {
      ...next,
      has_access_token: Boolean(env.WHATSAPP_ACCESS_TOKEN),
      has_app_secret: Boolean(env.WHATSAPP_APP_SECRET),
    };
  });
}
