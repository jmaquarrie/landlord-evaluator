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

  app.get('/api/maestro/work', async req=>{
    personOwner(req);
    if(accessOf(req).manager)throw forbidden('Only the owner can review Maestro activity.');
    const [drafts,history,changes,findings]=await Promise.all([
      db.query(`SELECT id,title,COALESCE((SELECT detail->>'why' FROM assistant_actions a WHERE a.approval_id=approvals.id ORDER BY at DESC LIMIT 1),summary,'Owner review required before contacting anyone.') AS why,created_at AS at,payload->>'to' AS recipient
        FROM approvals WHERE way='assistant' AND status='pending' AND (expires_at IS NULL OR expires_at>now()) ORDER BY created_at`),
      db.query(`SELECT id,title,COALESCE((SELECT detail->>'why' FROM assistant_actions a WHERE a.approval_id=approvals.id ORDER BY at DESC LIMIT 1),summary,'Owner review required before contacting anyone.') AS why,status,updated_at AS at FROM approvals WHERE way='assistant'
        AND status<>'pending' ORDER BY updated_at DESC LIMIT 60`),
      db.query(`SELECT id,title,path,at,detail->>'why' AS why,CASE WHEN undone_at IS NULL THEN 'Recorded' ELSE 'Undone' END AS status
        FROM assistant_actions WHERE approval_id IS NULL AND detail->>'why' IS NOT NULL ORDER BY at DESC LIMIT 60`),
      db.query(`SELECT f.id,f.title,f.detail,c.name AS agent,CASE WHEN a.status='done' THEN 'Asked'
        WHEN a.status='pending' THEN 'Draft ready' WHEN c.email IS NULL THEN 'Add an email address'
        WHEN a.status IS NULL THEN 'Open' ELSE a.status END AS state FROM agent_findings f
        JOIN contacts c ON c.id=f.agent_contact_id LEFT JOIN approvals a ON a.id=f.approval_id
        WHERE f.status='open' AND c.deleted_at IS NULL ORDER BY f.updated_at DESC LIMIT 60`)
    ]);
    return {pending:drafts.rows,activity:[...history.rows,...changes.rows].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)),findings:findings.rows};
  });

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
