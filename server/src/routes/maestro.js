import { localTranscript } from '../integrations/localVoice.js';
import { badRequest } from '../domain/errors.js';
// Property Maestro API: live brief, manual refresh, settings, sealed TTS key, and optional speech proxy.
import { forbidden, requireOwner } from '../domain/access.js';
import {
  getMaestroSettings,
  latestMaestroBrief,
  refreshMaestroBrief,
  saveMaestroSettings,
  setMaestroTtsKey,
  synthesizeSpeech,
} from '../domain/maestro.js';
import { defaultAgentFor, parseAgent } from '../domain/hermes.js';
import { selectedAgent } from '../domain/workshop.js';
import { accessOf, actorOf } from './records.js';

export default async function maestroRoutes(app, { db, env = process.env, fetchImpl = fetch }) {
  const owner = (req) => requireOwner(accessOf(req));
  const personOwner = (req) => {
    owner(req);
    if (accessOf(req).automation) throw forbidden('Sign in as the owner to change Property Maestro settings.');
  };

  const backingMeta = async () => {
    const backingAgent = await defaultAgentFor(db, 'maestro').catch(() => null);
    if (!backingAgent) return { backingAgent: null, backingName: null };
    const chosen = await selectedAgent(db, parseAgent(backingAgent)).catch(() => null);
    return { backingAgent, backingName: chosen?.name || chosen?.model || backingAgent };
  };

  app.get('/api/maestro/brief', async (req) => {
    owner(req);
    const [snapshot, settings, backing] = await Promise.all([
      latestMaestroBrief(db, { maxAgeMinutes: 15, refreshIfStale: true, fetchImpl, env }),
      getMaestroSettings(db, env),
      backingMeta(),
    ]);
    return { snapshot, settings, localConfigured: Boolean(env.MAESTRO_LOCAL_URL), ...backing };
  });

  app.post('/api/maestro/refresh', async (req) => {
    owner(req);
    const snapshot = await refreshMaestroBrief(db, {
      trigger: 'manual',
      actor: actorOf(req),
      useAi: req.body?.useAi,
      fetchImpl,
      env,
    });
    const backing = await backingMeta();
    return { snapshot, ...backing };
  });

  app.get('/api/maestro/settings', async (req) => {
    owner(req);
    return getMaestroSettings(db, env);
  });

  app.put('/api/maestro/settings', async (req) => {
    personOwner(req);
    return saveMaestroSettings(db, req.body || {}, { actor: actorOf(req), env });
  });

  app.put('/api/maestro/tts-key', async (req) => {
    personOwner(req);
    return setMaestroTtsKey(db, req.body?.key ?? '', { actor: actorOf(req) });
  });

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.post('/api/maestro/transcribe', { bodyLimit: 1440000 }, async (req, reply) => {
    personOwner(req);
    if ((await getMaestroSettings(db, env)).voiceProvider !== 'local') throw badRequest('Select Local voice first.');
    reply.header('cache-control','no-store');
    return localTranscript(req.body, {fetchImpl, env});
  });

  app.post('/api/maestro/speak', async (req, reply) => {
    owner(req);
    const { buffer, contentType } = await synthesizeSpeech(db, req.body || {}, { fetchImpl, env });
    reply.header('cache-control', 'no-store');
    return reply.type(contentType).send(buffer);
  });
}
