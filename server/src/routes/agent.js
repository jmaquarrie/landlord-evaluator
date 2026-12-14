// Agent operations: approval queue, AI usage and cap, document search and questions.
//   POST /api/approvals                    propose (Hermes, n8n): { kind, title, summary, payload, record_type, record_id, entity_id, executor, expiresInDays }
//   GET  /api/approvals?status=&executor=  list (the executor polls ?status=approved&executor=n8n)
//   POST /api/approvals/:id/decide         { decision: approve|reject, note, payload } people only (or X-Approval-Token)
//   POST /api/approvals/:id/complete       { ok, result } the executor reports back
//   POST /api/chasers/run                  { dryRun? } draft certificate and repair chasers for approval
//   GET  /api/ai/budget                    month's spend vs cap
//   GET  /api/ai/allowance?estimateGbp=    may a paid job run now?
//   POST /api/ai/usage                     log tokens from Hermes/n8n
//   GET  /api/documents/search?q=          full-text search over attachments
//   POST /api/documents/ask                { question }
//   POST /api/documents/reindex            { all? } extract text from attachments not yet read
import { timingSafeEqual } from 'node:crypto';
import { forbidden, requireOwner } from '../domain/access.js';
import { badRequest } from '../domain/errors.js';
import { complete, createApproval, decide, homeAssistantNotifier, listApprovals } from '../domain/approvals.js';
import { allowance, budgetStatus, logUsage } from '../domain/ai.js';
import { askDocuments, reindexAll, searchDocuments } from '../domain/documents.js';
import { ocrAvailable } from '../domain/ocr.js';
import { afterDone, runChasers } from '../domain/chasers.js';
import { getRecord } from '../domain/records.js';
import { RECORD_TYPE_PATHS } from '../domain/resources.js';
import { accessOf, actorOf } from './records.js';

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

export default async function agentRoutes(app, { db, attachmentsDir, fetchImpl, notify, askAi = askAiConfig(), approvalToken = process.env.APPROVAL_TOKEN }) {
  const notifier = notify !== undefined ? notify : homeAssistantNotifier({
    url: process.env.HA_URL, token: process.env.HA_TOKEN, service: process.env.HA_NOTIFY_SERVICE, fetchImpl,
  });

  app.post('/api/approvals', async (req, reply) => {
    requireOwner(accessOf(req));
    const a = await createApproval(db, req.body || {}, { actor: actorOf(req), notify: notifier });
    reply.code(201);
    return a;
  });

  app.get('/api/approvals', async (req) => {
    requireOwner(accessOf(req));
    return listApprovals(db, { status: req.query.status || null, executor: req.query.executor || null, limit: req.query.limit });
  });

  // A person decides. The automation token alone may not (so an assistant can't approve itself);
  // Home Assistant's callback sends X-Approval-Token (APPROVAL_TOKEN) as well.
  app.post('/api/approvals/:id/decide', async (req) => {
    const access = accessOf(req);
    requireOwner(access);
    const viaHa = sameSecret(req.headers['x-approval-token'], approvalToken);
    if (access.automation && !viaHa) throw forbidden('Approvals need a person: sign in, or use the Home Assistant callback');
    const actor = viaHa && access.automation ? `${access.actor} (phone)` : actorOf(req);
    return decide(db, req.params.id, req.body || {}, { actor });
  });

  app.post('/api/approvals/:id/complete', async (req) => {
    requireOwner(accessOf(req));
    const a = await complete(db, req.params.id, { ok: req.body?.ok !== false, result: req.body?.result ?? null }, { actor: actorOf(req) });
    if (a.status === 'done') await afterDone(db, a);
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

  app.get('/api/documents/search', async (req) => {
    const access = accessOf(req);
    if (!req.query.q) throw badRequest('q is required');
    return searchDocuments(db, req.query.q, { limit: Math.min(50, Number(req.query.limit) || 20), allowed: allowedFor(access) });
  });

  app.post('/api/documents/ask', async (req) => {
    const access = accessOf(req);
    const question = String(req.body?.question || '').trim();
    if (!question) throw badRequest('question is required');
    return askDocuments(db, question, { ai: req.body?.useAi === false ? null : askAi, fetchImpl, allowed: allowedFor(access), actor: actorOf(req) });
  });

  app.get('/api/documents/config', async () => ({ aiAvailable: Boolean(askAi), aiModel: askAi?.model || null }));

  // What is set up on the server (no secrets), for Settings > Assistant.
  app.get('/api/agent/config', async (req) => {
    requireOwner(accessOf(req));
    const indexed = (await db.query("SELECT text_status, count(*)::int AS n FROM attachments GROUP BY text_status")).rows;
    return {
      homeAssistant: Boolean(notifier), approvalToken: Boolean(approvalToken), askAiModel: askAi?.model || null, ocr: await ocrAvailable(),
      documents: Object.fromEntries(indexed.map((r) => [r.text_status || 'not_read', r.n])),
    };
  });

  app.post('/api/documents/reindex', async (req) => {
    requireOwner(accessOf(req));
    return reindexAll(db, attachmentsDir, { onlyMissing: !req.body?.all });
  });
}
