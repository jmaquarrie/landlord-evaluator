import { cleanClosedFiles } from './domain/dealFiles.js';
// Builds the HTTP app. index.js starts it; tests call buildApp with an in-memory database.
import recordNameRoutes from './routes/recordNames.js';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import compress from '@fastify/compress';
import { constants as zlib } from 'node:zlib';
import { existsSync, readFileSync } from 'node:fs';

const { version: APP_VERSION } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
import { HttpError } from './domain/errors.js';
import { publishEvent } from './domain/events.js';
import { topicForApiPath } from '../../src/lib/liveTopics.js';
import { loadDomain, publicUrl } from './domain/publicUrl.js';
import autopilotRoutes from './routes/autopilot.js';
import googleDirectRoutes from './routes/googleDirect.js';
import portalRoutes from './routes/portals.js';
import voiceRoutes from './routes/voice.js';
import passkeyRoutes from './routes/passkeys.js';
import recordRoutes from './routes/records.js';
import configRoutes from './routes/config.js';
import attachmentRoutes from './routes/attachments.js';
import stateRoutes from './routes/state.js';
import authRoutes from './routes/auth.js';
import statementRoutes from './routes/statements.js';
import freeagentRoutes from './routes/freeagent.js';
import reportRoutes from './routes/reports.js';
import lenderPackRoutes from './routes/lenderPack.js';
import reportBuilderRoutes from './routes/reportBuilder.js';
import historyRoutes from './routes/history.js';
import logRoutes from './routes/logs.js';
import mcpRoutes from './routes/mcp.js';
import { createLogs, jobLogger, watchServer } from './domain/logs.js';
import prospectingRoutes from './routes/prospecting.js';
import agentRoutes, { askAiConfig } from './routes/agent.js';
import planningRoutes from './routes/planning.js';
import feedbackRoutes from './routes/feedback.js';
import reviewRoutes from './routes/review.js';
import researchRoutes from './routes/research.js';
import hermesRoutes from './routes/hermes.js';
import areaRoutes from './routes/area.js';
import storageRoutes from './routes/storage.js';
import { createStorage } from './domain/storage.js';
import importRoutes from './routes/imports.js';
import directCallRoutes from './routes/directCalls.js';
import recipeRoutes from './routes/recipes.js';
import notificationRoutes from './routes/notifications.js';
import serverWatchRoutes from './routes/serverWatch.js';
import connectionRoutes from './routes/connections.js';
import briefRoutes from './routes/brief.js';
import viewingReplyRoutes from './routes/viewingReply.js';
import eventRoutes from './routes/events.js';
import whatsappRoutes from './routes/whatsapp.js';
import rentLedgerRoutes from './routes/rentLedger.js';
import amortisationHpiRoutes from './routes/amortisationHpi.js';
import signingRoutes from './routes/signing.js';
import shareLinkRoutes from './routes/shareLinks.js';
import savedViewRoutes from './routes/savedViews.js';
import strategyRoutes from './routes/strategy.js';
import { registerQueueRoutes } from './routes/queue.js';
import { sameSecret, sessionFromToken, usersExist } from './domain/auth.js';
import { dropHidden, managerMay, redact } from './domain/areaRules.js';
import { OWNER_SETTINGS } from './routes/config.js';
import { pagePolicy } from './domain/webSafety.js';
import invoicingRoutes from './routes/invoicing.js';
import maestroRoutes from './routes/maestro.js';

/**
 * @param {object} opts
 * @param {{query: Function}} opts.db          from db.js connect()
 * @param {string} opts.attachmentsDir         where uploaded files go
 * @param {string} [opts.apiToken]             automation token (n8n, Hermes): full access, actor from X-Actor
 * @param {string} [opts.staticDir]            built frontend (dist/) to serve, if present
 * @param {number} [opts.maxUploadMb]
 * @param {object|null} [opts.statementAi]   AI statement reader {url,key,model}; defaults to STATEMENT_AI_* env
 * @param {Function} [opts.fetchImpl]        fetch for the AI reader and Companies House (tests)
 * @param {object|null} [opts.freeagent]     FreeAgent OAuth app {clientId, clientSecret, redirectUri, environment}; defaults to FREEAGENT_* env
 * @param {string} [opts.companiesHouseKey]  defaults to COMPANIES_HOUSE_API_KEY env
 * @param {object} [opts.agent]              { notify, askAi, approvalToken } overrides for tests
 * @param {boolean} [opts.runRecipes]        run the 60s recipe scheduler worker
 * @param {boolean} [opts.runAlerts]         send the daily brief and urgent alerts to people's phones
 */
/** Parse TRUST_PROXY env setting into Fastify's trustProxy option. */
export function parseTrustProxy(raw) {
  if (raw === undefined || raw === null || raw === '' || raw === false) return false;
  if (raw === true) return true;
  const s = String(raw).trim();
  if (!s || s === 'false' || s === '0') return false;
  if (s === 'true') return true;
  if (/^\d+$/.test(s)) return Number(s);
  return s;
}

export async function buildApp({ db, attachmentsDir, apiToken, staticDir, maxUploadMb = 50, logger = false, statementAi, fetchImpl, companiesHouseKey, freeagent, agent = {}, trustProxy = false, runScheduled = false, runEngagement = false, runRecipes = false, runAlerts = false, runAutopilot = false }) {
  const logs = createLogs(db);
  const app = Fastify({ logger: logger === true ? jobLogger(logs) : logger, bodyLimit: 20 * 1024 * 1024, trustProxy });
  watchServer(app, logs);
  app.decorate('logs', logs);

  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body;
    if (!body || !body.trim()) {
      const err = new Error("Body cannot be empty when content-type is set to 'application/json'");
      err.statusCode = 400;
      return done(err);
    }
    try {
      done(null, JSON.parse(body));
    } catch (err) {
      err.statusCode = 400;
      done(err);
    }
  });

  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body;
    done(null, Object.fromEntries(new URLSearchParams(body)));
  });

  // Gzip/brotli for JSON and pages. Lists such as tasks and contacts shrink by about 90%.
  // Brotli at a low level keeps CPU cost per request tiny; built files are compressed at
  // build time instead (see vite.config.js) and served by @fastify/static below.
  await app.register(compress, {
    threshold: 1024,
    encodings: ['br', 'gzip'],
    brotliOptions: { params: { [zlib.BROTLI_PARAM_QUALITY]: 4 } },
    zlibOptions: { level: 6 },
  });

  // Weak ETag + 304 Not Modified for GET /api/* JSON responses: avoids re-sending unchanged payloads.
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.method !== 'GET' || reply.statusCode !== 200 || typeof payload !== 'string') return payload;
    if (!req.url.startsWith('/api/') || req.url.startsWith('/api/events')) return payload;
    const ct = String(reply.getHeader('content-type') || '');
    if (!ct.includes('application/json')) return payload;
    let h = 2166136261;
    for (let i = 0; i < payload.length; i += 1) {
      h ^= payload.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const etag = `W/"${payload.length}-${(h >>> 0).toString(36)}"`;
    reply.header('etag', etag);
    if (!reply.getHeader('cache-control')) reply.header('cache-control', 'private, no-cache');
    if (req.headers['if-none-match'] === etag) {
      reply.code(304);
      return '';
    }
    return payload;
  });

  await app.register(multipart, { limits: { fileSize: maxUploadMb * 1024 * 1024, files: 20 } });

  // Who is calling. Order: automation token, then a user's session token. With no users and no
  // automation token set, the server is open (first run / local use) and acts as the owner.
  const PUBLIC = new Set(['/api/health', '/api/auth/status', '/api/auth/setup', '/api/auth/login', '/api/auth/link', '/api/auth/link/redeem', '/api/auth/passkeys/login/options', '/api/auth/passkeys/login/verify', '/api/freeagent/callback', '/api/storage/gdrive/callback', '/api/google/callback', '/api/recipes/webhooks/telegram', '/api/calendar/feed/:file', '/api/approvals/signed/:token', '/api/whatsapp/webhook', '/api/public/sign/:token', '/api/public/sign/:token/file', '/api/public/sign/:token/certificate', '/api/public/share/:token', '/api/public/share/:token/unlock', '/api/public/share/:token/pdf']);
  const readCookie = (header, name) => {
    if (!header) return null;
    for (const part of String(header).split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      if (part.slice(0, idx).trim() === name) {
        try {
          return decodeURIComponent(part.slice(idx + 1).trim());
        } catch {
          return null;
        }
      }
    }
    return null;
  };
  const sameOriginForCookie = (req) => {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      const o = new URL(origin);
      if (req.headers.host && o.host === req.headers.host) return true;
      const pub = publicUrl(db, agent.env || process.env);
      if (pub && URL.canParse(pub) && o.origin === new URL(pub).origin) return true;
      return false;
    } catch {
      return false;
    }
  };
  app.addHook('onRequest', async (req, reply) => {
    // Go by the route that will run, not by the address as typed: /%61pi/users is also /api/users.
    const url = req.routeOptions?.url || req.url.split('?')[0];
    if (!url.startsWith('/api/') && !req.url.startsWith('/api/')) return;
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;
    const isN8nProxy = ['/api/hermes/n8n-proxy', '/api/hermes/n8n-proxy/*'].includes(url);
    const n8nCookie = !bearer && isN8nProxy ? readCookie(req.headers.cookie, 'nectar_n8n_session') : null;
    const sessionCookie = !bearer && !n8nCookie ? readCookie(req.headers.cookie, 'nectar_session') : null;
    const token = bearer || n8nCookie || sessionCookie;
    const usedSessionCookie = Boolean(sessionCookie && !bearer && !n8nCookie);
    // The name an automation gives itself for History. It can't be a person's, or an outside agent's.
    const named = String(req.headers['x-actor'] || '').slice(0, 60);
    const xActor = /@|^agent:/i.test(named) ? '' : named;
    if (apiToken && bearer && sameSecret(bearer, apiToken)) {
      req.access = { actor: xActor || 'automation', isOwner: true, automation: true, read: new Set(), write: new Set() };
      return;
    }
    if (token) {
      const session = await sessionFromToken(db, token);
      if (session) {
        if (usedSessionCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sameOriginForCookie(req)) {
          return reply.code(403).send({ error: 'Cross-origin request refused' });
        }
        req.user = session.user;
        req.access = session.access;
        req.sessionToken = token;
        if (req.access.manager && !PUBLIC.has(url) && !(await managerMay(db, req))) {
          return reply.code(403).send({ error: "Your account doesn't have access to this. Ask the owner to switch it on.", details: { noAccess: true } });
        }
        return;
      }
    }
    if (PUBLIC.has(url)) return;
    if (!apiToken && !(await usersExist(db))) {
      req.access = { actor: xActor || 'owner', isOwner: true, read: new Set(), write: new Set() };
      return;
    }
    return reply.code(401).send({ error: token ? 'Session expired: sign in again' : 'Sign in first' });
  });

  // What a manager has no area for never leaves the server, and can't be overwritten by a form that didn't show it.
  app.addHook('preHandler', async (req) => { if (req.access?.manager) dropHidden(req); });
  app.addHook('preSerialization', async (req, reply, payload) => (req.access?.manager && reply.statusCode < 400 ? redact(req, payload, { ownerSettings: OWNER_SETTINGS }) : payload));

  // Other sites can't show the app inside their own page, and browsers don't guess at file types.
  // The n8n editor is passed through as it is.
  app.addHook('onSend', async (req, reply, payload) => {
    const routeUrl = req.routeOptions?.url || '';
    if (routeUrl.startsWith('/api/hermes/n8n-proxy')) return payload;
    if (routeUrl.startsWith('/portal/')) {
      if (req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https') {
        reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
      }
      return payload;
    }
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'SAMEORIGIN');
    reply.header('referrer-policy', 'strict-origin-when-cross-origin');
    if (req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https') {
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  // Notify connected browsers when any API mutation succeeds so pages refresh without polling.
  app.addHook('onResponse', async (req, reply) => {
    if (reply.statusCode >= 400) return;
    if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) return;
    const rawUrl = req.url.split('?')[0];
    const evt = topicForApiPath(rawUrl, req.method);
    if (!evt) return;
    const id = req.params?.id ? String(req.params.id) : undefined;
    const isOwnerOnly = evt.type === 'autopilot' || ['users', 'domain', 'mcp', 'server-watch', 'protection', 'storage', 'data-automation'].includes(evt.resource);
    publishEvent(evt.type, { resource: evt.resource, ...(id ? { id } : {}), method: req.method }, { ownerOnly: isOwnerOnly });
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.message, details: err.details });
    }
    // Postgres constraint errors are the caller's fault, not a server crash.
    if (err.code && /^(23|22)/.test(String(err.code))) {
      return reply.code(400).send({ error: err.message, code: err.code });
    }
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    req.crash = err;
    req.log.error(err);
    return reply.code(500).send({ error: 'Server error' });
  });

  app.get('/api/health', async () => {
    await db.query('SELECT 1');
    return { ok: true, version: APP_VERSION };
  });

  await app.register(authRoutes, { db, ...(agent.env ? { env: agent.env } : {}), ...(fetchImpl ? { fetchImpl } : {}) });
  await app.register(stateRoutes, { db });
  await loadDomain(db);
  await app.register(configRoutes, { db, ...(agent.env ? { env: agent.env } : {}), ...(fetchImpl ? { fetchImpl } : {}) });
  const storage = createStorage({ db, dir: attachmentsDir, env: agent.env || process.env, ...(fetchImpl ? { fetchImpl } : {}) });
  app.decorate('cleanClosedFiles',()=>cleanClosedFiles(db,storage));
  await app.register(storageRoutes, { storage });
  await app.register(attachmentRoutes, { db, attachmentsDir, storage });
  await app.register(statementRoutes, { db, attachmentsDir, storage, ...(statementAi !== undefined ? { ai: statementAi } : {}), fetchImpl });
  await app.register(reportRoutes, { db });
  await app.register(lenderPackRoutes, { db, storage });
  await app.register(reportBuilderRoutes, { db });
  await app.register(historyRoutes, { db });
  await app.register(logRoutes, { db, logs });
  await mcpRoutes(app, { db });
  await app.register(prospectingRoutes, { db, fetchImpl, askAi: agent.askAi !== undefined ? agent.askAi : askAiConfig() });
  await app.register(planningRoutes, { db, ...(fetchImpl ? { fetchImpl } : {}) });
  await app.register(feedbackRoutes, { db });
  await app.register(reviewRoutes, { db });
  await app.register(importRoutes, { db });
  await app.register(areaRoutes, { db, ...(fetchImpl ? { fetchImpl } : {}), ...(agent.env ? { env: agent.env } : {}) });
  await app.register(researchRoutes, { db, askAi: agent.askAi !== undefined ? agent.askAi : askAiConfig(), fetchImpl, runScheduled, env: agent.env || process.env });
  await app.register(hermesRoutes, { db, storage, ...(fetchImpl ? { fetchImpl } : {}), ...(agent.env ? { env: agent.env } : {}) });
  await app.register(maestroRoutes, { db, ...(fetchImpl ? { fetchImpl } : {}), ...(agent.env ? { env: agent.env } : {}) });
  await app.register(agentRoutes, { db, runEngagement, attachmentsDir, storage, fetchImpl, ...(freeagent !== undefined ? { freeagent } : {}), ...(statementAi !== undefined ? { statementAi } : {}), ...agent });
  await app.register(freeagentRoutes, { db, fetchImpl, ...(freeagent !== undefined ? { cfg: freeagent } : {}) });
  await app.register(directCallRoutes, { db, attachmentsDir, env: agent.env || process.env, ...(fetchImpl ? { fetchImpl } : {}) });
  await app.register(recipeRoutes, {
    db,
    attachmentsDir,
    env: agent.env || process.env,
    fetchImpl,
    askAi: agent.askAi !== undefined ? agent.askAi : askAiConfig(),
    notify: agent.notify,
    runRecipes,
  });
  await app.register(notificationRoutes, { db });
  await app.register(serverWatchRoutes, { db, ...(agent.env ? { env: agent.env } : {}), timer: runAlerts, ...(fetchImpl ? { fetchImpl } : {}) });
  await app.register(connectionRoutes, { db, runRecipes, storage, companiesHouseKey, env: agent.env || process.env, ...(fetchImpl ? { fetchImpl } : {}) });
  await app.register(briefRoutes, { db, env: agent.env || process.env, runAlerts, ...(fetchImpl ? { fetchImpl } : {}) });
  await app.register(autopilotRoutes, { db, env: agent.env || process.env, fetchImpl, storage, freeagentCfg: freeagent, runAutopilot });
  await app.register(googleDirectRoutes, { db, env: agent.env || process.env, fetchImpl, storage });
  await app.register(invoicingRoutes, { db, storage, fetchImpl, ...(freeagent !== undefined ? { cfg: freeagent } : {}) });
  await app.register(portalRoutes, { db, storage, env: agent.env || process.env, fetchImpl });
  await app.register(voiceRoutes, { db, env: agent.env || process.env, fetchImpl });
  await app.register(passkeyRoutes, { db, env: agent.env || process.env });
  await app.register(recordNameRoutes, { db });
  await app.register(viewingReplyRoutes, { db, env: agent.env || process.env, ...(fetchImpl ? { fetchImpl } : {}) });
  await app.register(eventRoutes);
  await app.register(whatsappRoutes, { db, env: agent.env || process.env, fetchImpl, notify: agent.notify || null });
  await app.register(rentLedgerRoutes, { db, notify: agent.notify || null });
  await app.register(amortisationHpiRoutes, { db, fetchImpl });
  await app.register(signingRoutes, { db, storage, notify: agent.notify || null, env: agent.env || process.env });
  await app.register(shareLinkRoutes, { db });
  await app.register(savedViewRoutes, { db });
  await app.register(strategyRoutes, { db, env: agent.env || process.env, ...(fetchImpl ? { fetchImpl } : {}) });
  registerQueueRoutes(app, { db });
  await app.register(recordRoutes, { db, fetchImpl, ...(companiesHouseKey !== undefined ? { companiesHouseKey } : {}) });

  if (staticDir && existsSync(staticDir)) {
    // Files under assets/ have a content hash in their name, so browsers can keep them for a
    // year. Everything else (index.html, icons, manifest) is checked on each visit so a new
    // release shows up straight away. preCompressed serves the .br/.gz copies the build made.
    const index = `${staticDir}/index.html`;
    const policy = existsSync(index) ? pagePolicy(readFileSync(index, 'utf8')) : null;
    await app.register(fastifyStatic, {
      root: staticDir,
      preCompressed: true,
      cacheControl: false,
      setHeaders(reply, filePath) {
        const immutable = /[\\/](?:assets|fonts)[\\/]/.test(filePath);
        if (policy && /\.html(\.(br|gz))?$/.test(filePath)) reply.header('content-security-policy', policy);
        reply.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }

  return app;
}
