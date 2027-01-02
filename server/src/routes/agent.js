import {activityTarget,appendActivity,recordActivity,recordCalls} from '../domain/activity.js';
// Agent operations: approval queue, AI usage and cap, document search and questions.
//   POST /api/approvals                    propose (Hermes, n8n): { kind, title, summary, payload, record_type, record_id, entity_id, executor, expiresInDays }
//   GET  /api/approvals?status=&executor=  list (the executor polls ?status=approved&executor=n8n)
//   GET  /api/approvals/:id/form           the Action window: details, choices and settings for this item (domain/decisionForms.js)
//   POST /api/approvals/:id/form/suggest   AI reads the file and fills the form in. Nothing is decided
//   POST /api/approvals/:id/decide         { decision: approve|reject, note, form: { outcome, values } | payload } people only (or X-Approval-Token)
//   POST /api/approvals/:id/complete       { ok, result } the executor reports back
//   POST /api/chasers/run                  { dryRun? } draft certificate and repair chasers for approval
//   GET  /api/ai/budget                    month's spend vs cap
//   GET  /api/ai/allowance?estimateGbp=    may a paid job run now?
//   POST /api/ai/usage                     log tokens from Hermes/n8n
//   GET  /api/documents/search?q=          full-text search over attachments
//   POST /api/documents/ask                { question }
//   POST /api/documents/reindex            { all? } extract text from attachments not yet read
import { timingSafeEqual } from 'node:crypto';
import { inspectRecords } from '../domain/agentRecords.js';
import { forbidden, requireOwner } from '../domain/access.js';
import { badRequest } from '../domain/errors.js';
import { combineNotifiers, complete, createApproval, decide, homeAssistantNotifier, listApprovals, snoozeDecision, webhookNotifier } from '../domain/approvals.js';
import { answeredDecision, decisionForm, suggestDecision } from '../domain/decisionForms.js';
import { withRuns } from '../domain/runRecords.js';
import { runAppExecutor } from '../domain/executors.js';
import { afterRejected } from '../domain/freeagentBooks.js';
import { freeagentConfig } from '../domain/freeagent.js';
import { insights } from '../domain/insights.js';
import { allowance, budgetStatus, logUsage } from '../domain/ai.js';
import { askDocuments, reindexAll, searchDocuments } from '../domain/documents.js';
import { ocrAvailable } from '../domain/ocr.js';
import { checkCall } from '../domain/callRequests.js';
import { afterDone, runChasers } from '../domain/chasers.js';
import { getRecord } from '../domain/records.js';
import { RECORD_TYPE_PATHS } from '../domain/resources.js';
import { messageApproval, saveMessageApproval } from '../domain/sendGate.js';
import { getAutopilotSettings } from '../domain/autopilot.js';
import { accessOf, actorOf } from './records.js';
import { syncDraftWithApproval } from '../domain/email.js';
import { documentLibrary } from '../domain/documentLibrary.js';
import { onRecipeApprovalDecided, tickScheduler } from '../domain/recipes/engine.js';
import { createProviders } from '../domain/recipes/providers.js';
import { resolveAiForFunction } from '../domain/hermes.js';
import engagementRoutes from './engagement.js';
import emailRoutes from './email.js';
import agentWatchRoutes from './agentWatch.js';
import rentalLawRoutes from './rentalLaw.js';
import maintenanceRoutes from './maintenance.js';
import captureRoutes, { scanReader } from './captures.js';
import { advanceJobs, jobApprovalChanged } from '../domain/maintenance.js';
import { publicUrl } from '../domain/publicUrl.js';

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

export function askAiConfig(env = process.env) {
  const url = env.ASK_AI_URL || env.STATEMENT_AI_URL;
  const model = env.ASK_AI_MODEL || env.STATEMENT_AI_MODEL;
  if (!url || !model) return null;
  return { url, model, key: env.ASK_AI_KEY || (env.ASK_AI_URL ? '' : env.STATEMENT_AI_KEY) || '' };
}

export default async function agentRoutes(app, { db, runEngagement=false, attachmentsDir, storage = null, fetchImpl, notify, askAi = askAiConfig(), approvalToken = process.env.APPROVAL_TOKEN, freeagent = freeagentConfig(), env = null, statementAi }) {
  // New approvals are announced by webhook (n8n → Telegram, email, Hermes...) and/or Home Assistant.
  const notifier = notify !== undefined ? notify : combineNotifiers(
    webhookNotifier({ url: process.env.APPROVAL_WEBHOOK_URL, secret: process.env.APPROVAL_WEBHOOK_SECRET, appUrl: () => publicUrl(db), fetchImpl }),
    homeAssistantNotifier({ url: process.env.HA_URL, token: process.env.HA_TOKEN, service: process.env.HA_NOTIFY_SERVICE, fetchImpl }),
  );
  await app.register(engagementRoutes,{db,runEngagement,notify:notifier,fetchImpl,env:env||process.env});
  await app.register(agentWatchRoutes, { db, notify: notifier, timer: runEngagement });
  await app.register(rentalLawRoutes, { db, fetchImpl, notify: notifier, timer: runEngagement });
  await app.register(maintenanceRoutes, { db, notify: notifier, timer: runEngagement });
  // New evidence or a decision may move a repair on. The request that brought it never fails for it.
  const followJobs = () => advanceJobs(db, { notify: notifier })
    .then((r) => { for (const e of r.errors) app.log.warn(e, 'maintenance job'); }, (err) => app.log.error(err));
  const emailListeners = new Set();
  const readScan = scanReader({ db, storage, ai: statementAi !== undefined ? statementAi : askAi, env: env || process.env, fetchImpl, log: app.log });
  await app.register(captureRoutes, { db, storage, read: readScan });
  await app.register(emailRoutes, { db, readScan, followJobs, listeners: emailListeners, storage, notify: notifier, fetchImpl, ...(env ? { env } : {}), ...(statementAi !== undefined ? { statementAi } : {}) });

  app.post('/api/agent/activity', async req => {
    requireOwner(accessOf(req));
    return recordActivity(db,req.body || {});
  });
  app.post('/api/agent/activity/last-call', async req => {
    requireOwner(accessOf(req));
    const {type,id}=await activityTarget(db,req.body?.type,req.body?.id);
    const [last]=await recordCalls(db,type,id,1,true);
    return {summary:last?.summary || ''};
  });
  app.post('/api/agent/activity/note', async (req,reply) => {
    requireOwner(accessOf(req));
    const result=await appendActivity(db,req.body || {},actorOf(req));
    reply.code(201);
    return result;
  });

  app.post('/api/agent/records', async req => {
    requireOwner(accessOf(req));
    return inspectRecords(db, req.body || {});
  });

  // A message asked for here was written outside NectarOS, so it always waits for a person (domain/sendGate.js).
  app.post('/api/approvals', async (req, reply) => {
    requireOwner(accessOf(req));
    if (['engagement','workshop_agent'].includes(req.body?.record_type)) throw forbidden('Use the relevant owner workflow to request this approval.');
    // Nothing carries out a loosely worded call or text once approved, so say how to ask for one that works.
    const b = req.body || {};
    if (['other', 'message'].includes(b.kind) && b.record_type !== 'recipe_run' && (/^(place |make |a )?(phone |telephone )?(call|ring|phone)\b/i.test(String(b.title || '').trim()) || /(^|_)call(_|$)/i.test(String(b.payload?.action || ''))))
      throw badRequest('Ask for a phone call with kind "call" and payload {contactId, brief} (the propose_call tool). NectarOS rings as soon as the owner approves.');
    const a = await createApproval(db, b, { actor: actorOf(req), notify: notifier });
    reply.code(201);
    return a;
  });

  const todayAccount = req => req.user ? 'user:' + req.user.id : 'local-owner';

  app.patch('/api/approvals/:id/snooze', async req => {
    const access = accessOf(req);
    requireOwner(access);
    if (access.automation) throw forbidden('Only a person can hide a decision on Today.');
    return snoozeDecision(db, req.params.id, todayAccount(req), req.body?.until, actorOf(req));
  });

  app.get('/api/approvals', async (req) => {
    requireOwner(accessOf(req));
    const list = await listApprovals(db, { recordId: req.query.record_id, status: req.query.status || null, executor: req.query.executor || null, limit: req.query.limit,
      todayAccount: req.query.view === 'today' && !accessOf(req).automation ? todayAccount(req) : null });
    // People see which run a decision came from and who it is for; an executor gets what it needs and no more.
    return accessOf(req).automation ? list : withRuns(db, list);
  });

  // The Action window: what this item is, what can be done with it, and the settings for each choice.
  const ownerOnly = (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('Only a person can act on a decision.');
  };
  app.get('/api/approvals/:id/form', async (req) => { ownerOnly(req); return decisionForm(db, req.params.id); });
  app.post('/api/approvals/:id/form/suggest', async (req) => {
    ownerOnly(req);
    return suggestDecision(db, req.params.id, { storage, ai: statementAi, env: env || process.env, fetchImpl, actor: actorOf(req) });
  });

  // A person decides. The automation token alone may not (so an assistant can't approve itself);
  // Home Assistant's callback sends X-Approval-Token (APPROVAL_TOKEN) as well.
  app.post('/api/approvals/:id/decide', async (req) => {
    const access = accessOf(req);
    requireOwner(access);
    if (access.manager && (await db.query("SELECT id FROM approvals WHERE id=$1 AND way='assistant'",[req.params.id])).rows.length) throw forbidden('Only the owner can review Maestro requests.');
    const viaHa = sameSecret(req.headers['x-approval-token'], approvalToken);
    if (access.automation && !viaHa) throw forbidden('Approvals need a person: sign in, or use the phone callback (X-Approval-Token)');
    const actor = viaHa && access.automation ? `${access.actor} (phone)` : actorOf(req);
    const { form, ...given } = req.body || {};
    let body = given;
    let edits = null;
    if (form && given.decision === 'approve') {
      ownerOnly(req);
      const answer = await answeredDecision(db, req.params.id, form, { storage, ai: statementAi, env: env || process.env, fetchImpl, actor, readScan });
      edits = answer.edits || null;
      body = { decision: 'approve', note: given.note, ...(answer.payload ? { payload: answer.payload } : {}), ...(answer.choice !== undefined ? { choice: answer.choice } : {}) };
    }
    await checkCall(db, req.params.id, body, { env: env || process.env });
    const a = await decide(db, req.params.id, body, { actor, edits, storage, env: env || process.env, ...(fetchImpl ? { fetchImpl } : {}), place: access.automation ? 'links' : 'app' });
    // Items the app carries out itself (e.g. explaining a bank line in FreeAgent) run straight away.
    if (a.status === 'approved' && a.executor === 'app') {
      const out = await runAppExecutor(db, a, { freeagent, fetchImpl, env:env||process.env, actor, askAi });
      if (a.payload?.action === 'start_maintenance') await followJobs();
      return out;
    }
    if (a.status === 'rejected') await afterRejected(db, a);
    if (await jobApprovalChanged(db, a)) await followJobs();
    await syncDraftWithApproval(db, a);
    if (a.payload?.action === 'send_email') for (const wake of emailListeners) wake();
    if (a.record_type === 'recipe_run') {
      const wokenRun = await onRecipeApprovalDecided(db, a, { actor });
      if (wokenRun && ['running', 'waiting'].includes(wokenRun.status)) {
        const prov = await createProviders({
          db,
          env: env || process.env,
          fetchImpl,
          askAi,
          dryRun: Boolean(wokenRun.dry_run),
        });
        await tickScheduler(db, {
          providers: prov,
          onlyRunId: wokenRun.id,
          notify: notifier,
          checkCronTriggers: false,
        }).catch(() => {});
      }
    }
    return a;
  });

  app.post('/api/approvals/:id/complete', async (req) => {
    requireOwner(accessOf(req));
    const a = await complete(db, req.params.id, { ok: req.body?.ok !== false, result: req.body?.result ?? null }, { actor: actorOf(req) });
    if (a.status === 'done') await afterDone(db, a);
    const sentId = await syncDraftWithApproval(db, a);
    if (await jobApprovalChanged(db, a, { sentId })) await followJobs();
    if (a.payload?.action === 'send_email') for (const wake of emailListeners) wake();
    return a;
  });

  // Draft chasers (certificates, over-limit repairs) into the approval queue. n8n runs it daily.
  app.post('/api/chasers/run', async (req) => {
    requireOwner(accessOf(req));
    return runChasers(db, { dryRun: req.body?.dryRun === true, actor: actorOf(req), notify: notifier });
  });

  app.get('/api/ai/budget', async (req) => {
    requireOwner(accessOf(req));
    return budgetStatus(db);
  });
  app.get('/api/ai/allowance', async (req) => {
    requireOwner(accessOf(req));
    const est = Number(req.query.estimateGbp || 0);
    if (!Number.isFinite(est) || est < 0) throw badRequest('estimateGbp must be 0 or more');
    return allowance(db, { estimateGbp: est });
  });
  app.post('/api/ai/usage', async (req, reply) => {
    requireOwner(accessOf(req));
    const b = req.body || {};
    if (!b.job) throw badRequest('job is required');
    const row = await logUsage(db, { job: b.job, provider: b.provider, model: b.model, promptTokens: b.promptTokens, completionTokens: b.completionTokens, costGbp: b.costGbp, actor: actorOf(req), ok: b.ok !== false, note: b.note });
    reply.code(201);
    return row;
  });

  // Members only see documents on records they can read.
  const allowedFor = (access) => (access.isOwner ? null : async (row) => {
    const p = RECORD_TYPE_PATHS[row.record_type];
    if (!p) return false;
    try { await getRecord(db, p, row.record_id, { access }); return true; } catch { return false; }
  });

  app.get('/api/documents/library', async (req) => documentLibrary(db, accessOf(req), req.query));

  app.get('/api/documents/search', async (req) => {
    const access = accessOf(req);
    if (!req.query.q) throw badRequest('q is required');
    return searchDocuments(db, req.query.q, {
      limit: Math.min(50, Number(req.query.limit) || 20), allowed: allowedFor(access),
      recordType: req.query.record_type || null, recordId: req.query.record_id || null,
    });
  });

  app.post('/api/documents/ask', async (req) => {
    const access = accessOf(req);
    const question = String(req.body?.question || '').trim();
    if (!question) throw badRequest('question is required');
    const ai = req.body?.useAi === false ? null : await resolveAiForFunction(db, 'documents', { fallbackAi: askAi });
    return askDocuments(db, question, { ai, fetchImpl, allowed: allowedFor(access), actor: actorOf(req) });
  });

  app.post('/api/investor/insights', async (req) => {
    requireOwner(accessOf(req));
    const ai = await resolveAiForFunction(db, 'finance', { fallbackAi: askAi });
    return insights(db, req.body || {}, { ai, fetchImpl, actor: actorOf(req) });
  });

  app.get('/api/documents/config', async () => {
    const ai = await resolveAiForFunction(db, 'documents', { fallbackAi: askAi });
    return { aiAvailable: Boolean(ai), aiModel: ai?.name || ai?.model || null };
  });

  // What is set up on the server (no secrets), for Settings > Assistant.
  app.get('/api/agent/config', async (req) => {
    requireOwner(accessOf(req));
    const indexed = (await db.query("SELECT text_status, count(*)::int AS n FROM attachments GROUP BY text_status")).rows;
    const docsAi = await resolveAiForFunction(db, 'documents', { fallbackAi: askAi });
    return {
      recentActivity: (await db.query(`SELECT
        (SELECT max(sent_at) FROM vapi_sms WHERE provider='telnyx' AND direction='inbound') AS "Telnyx SMS",
        (SELECT max(started_at) FROM call_records WHERE provider='vapi') AS "Vapi calls",
        (SELECT max(received_at) FROM emails WHERE direction='in') AS "Incoming mail",
        (SELECT max(updated_at) FROM viewings WHERE source LIKE 'google:%') AS "Google calendar entries",
        (SELECT max(last_sync_at) FROM freeagent_connections) AS "FreeAgent sync"`)).rows[0],
      homeAssistant: Boolean(process.env.HA_URL && process.env.HA_TOKEN && process.env.HA_NOTIFY_SERVICE), approvalWebhook: Boolean(process.env.APPROVAL_WEBHOOK_URL), approvalToken: Boolean(approvalToken), askAiModel: docsAi?.name || docsAi?.model || askAi?.model || null, ocr: await ocrAvailable(),
      documents: Object.fromEntries(indexed.map((r) => [r.text_status || 'not_read', r.n])),
    };
  });

  app.post('/api/documents/reindex', async (req) => {
    requireOwner(accessOf(req));
    return reindexAll(db, storage || attachmentsDir, { onlyMissing: !req.body?.all });
  });

  // Settings › Message approval. Anyone signed in may see whether Send sends, but only an owner can change it, by hand.
  app.get('/api/message-approval', async () => {
    const { maintenanceAutoApproveUnderGbp: limit, undoWindowMinutes: minutes } = await getAutopilotSettings(db);
    return { ...(await messageApproval(db)), limit, minutes };
  });
  app.put('/api/message-approval', async (req) => {
    ownerOnly(req);
    if (accessOf(req).manager) throw forbidden('Only an owner can change this.');
    return saveMessageApproval(db, req.body || {}, { actor: actorOf(req) });
  });
}
