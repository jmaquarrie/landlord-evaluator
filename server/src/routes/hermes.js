// Hermes chat (owner only; the agent can see the whole portfolio through its MCP connector).
//   GET    /api/hermes/config                  connections (no keys), chosen agent, settings
//   PUT    /api/hermes/connections/:id/key     { key } save or clear (empty) a connection's API key
//   POST   /api/hermes/connections/:id/test    does it answer?
//   GET    /api/hermes/agents                  every agent each connection lists (/v1/models)
//   GET    /api/hermes/setup                   lines to paste into Hermes (.env, config.yaml)
//   GET    /api/hermes/conversations           recent chats
//   GET    /api/hermes/conversations/:id       one chat with its messages
//   PATCH  /api/hermes/conversations/:id       { title }
//   DELETE /api/hermes/conversations/:id
//   POST   /api/hermes/chat                    { conversationId?, message, context?, agent? }
//          Streams Server-Sent Events: "start" {conversationId}, "delta" {text}, "done" {message}, "error" {error}
import http from 'node:http';
import https from 'node:https';
import { requestPublish, saveAgent, workshopStatus } from '../domain/workshop.js';
import { WORKSHOP_RESOURCE } from '../domain/resources.js';
import { forbidden, requireOwner } from '../domain/access.js';
import { HttpError, badRequest } from '../domain/errors.js';
import { audit } from '../domain/audit.js';
import { setting } from '../domain/settings.js';
import { createRecord, getRecord, listRecords, resource, updateRecord } from '../domain/records.js';
import { calendarSyncPayload, pushCalendarSync } from '../domain/calendar.js';
import {
  workshopInventory, chat, connections, getConversation, hermesSettings, listAgents,
  listConversations, runWebhookAgent, setKey, setupSnippet, testConnection,
} from '../domain/hermes.js';
import { workflowUrl } from '../../../src/lib/workflowUrl.js';
import { accessOf, actorOf } from './records.js';

const DEFAULT_N8N_URL = 'https://192.168.1.152:5678/';
const baseOf = (req, env) => (env?.PUBLIC_URL || `${req.protocol}://${req.headers.host}`).replace(/\/$/, '');

function webhookAccess(req) {
  const access = accessOf(req);
  if (access.automation && !req.headers['x-actor']) return { ...access, actor: 'n8n' };
  return access;
}

function validHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

function proxyRequest(targetUrl, method, headers, bodyBuf) {
  return new Promise((resolve, reject) => {
    const mod = targetUrl.protocol === 'https:' ? https : http;
    const req = mod.request(
      targetUrl,
      {
        method,
        headers,
        rejectUnauthorized: false, // Allow self-signed LAN certificates for local n8n (F-80)
        timeout: 30000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode || 502, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('timeout', () => { req.destroy(new Error('Upstream n8n timed out')); });
    req.on('error', reject);
    if (bodyBuf?.length && !['GET', 'HEAD'].includes(method.toUpperCase())) req.write(bodyBuf);
    req.end();
  });
}

export default async function hermesRoutes(app, { db, fetchImpl = fetch, env = process.env }) {
  const owner = (req) => requireOwner(accessOf(req));

  app.get('/api/hermes/config', async (req) => {
    owner(req);
    const s = await hermesSettings(db);
    return { connections: await connections(db, env), agent: s.agent, historyMessages: s.historyMessages, sendPageContext: s.sendPageContext, systemPrompt: s.systemPrompt };
  });

  app.put('/api/hermes/connections/:id/key', async (req) => {
    owner(req);
    return setKey(db, req.params.id, req.body?.key ? String(req.body.key).trim() : '');
  });

  app.post('/api/hermes/connections/:id/test', async (req) => {
    owner(req);
    return testConnection(db, req.params.id, { fetchImpl, env });
  });

  app.get('/api/hermes/agents', async (req) => {
    owner(req);
    return listAgents(db, { fetchImpl, env });
  });

  function workshopOwner(req) {
    owner(req);
    if (WORKSHOP_RESOURCE.scope!=='owner' || accessOf(req).automation) throw forbidden('Sign in as the owner to manage agents.');
  }
  app.get('/api/hermes/workshop',async req=>{
    workshopOwner(req);
    return {...await workshopStatus(db,env), ...await workshopInventory(db,{fetchImpl,env})};
  });
  const save=async (req,reply)=>{
    workshopOwner(req);
    const body=req.body||{};
    const {options}=typeof body.archived==='boolean' && req.params.id ? {options:[]} : await workshopInventory(db,{fetchImpl,env});
    const row=await saveAgent(db,req.params.id,body,actorOf(req),options);
    if(!req.params.id) reply.code(201);
    return row;
  };
  app.post('/api/hermes/workshop',save);
  app.patch('/api/hermes/workshop/:id',save);
  app.post('/api/hermes/workshop/:id/sync',async (req,reply)=>{
    workshopOwner(req);
    const out=await requestPublish(db,req.params.id,req.body||{},actorOf(req),env);
    reply.code(201);
    return out;
  });

  app.get('/api/hermes/setup', async (req) => {
    owner(req);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    return setupSnippet({ appUrl: env.PUBLIC_URL || (host ? `${proto}://${host}` : null) });
  });

  app.get('/api/hermes/conversations', async (req) => {
    owner(req);
    return listConversations(db, { limit: req.query.limit });
  });
  app.get('/api/hermes/conversations/:id', async (req) => {
    owner(req);
    return getConversation(db, req.params.id);
  });
  app.patch('/api/hermes/conversations/:id', async (req) => {
    owner(req);
    const title = String(req.body?.title || '').trim().slice(0, 120);
    if (!title) throw badRequest('title is required');
    const row = (await db.query('UPDATE chat_conversations SET title = $2, updated_at = now() WHERE id = $1 RETURNING *', [req.params.id, title])).rows[0];
    if (!row) throw new HttpError(404, 'Conversation not found');
    return row;
  });
  app.delete('/api/hermes/conversations/:id', async (req) => {
    owner(req);
    const row = (await db.query('DELETE FROM chat_conversations WHERE id = $1 RETURNING id', [req.params.id])).rows[0];
    if (!row) throw new HttpError(404, 'Conversation not found');
    return row;
  });

  app.post('/api/hermes/chat', async (req, reply) => {
    owner(req);
    const body = req.body || {};
    // Check the request before starting the stream, so mistakes come back as plain errors.
    if (!String(body.message || '').trim()) throw badRequest('Type a message first');
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      const out = await chat(db, body, {
        actor: actorOf(req), fetchImpl, env,
        onStart: (c) => send('start', { conversationId: c.id, title: c.title, agent: c.agent }),
        onDelta: (text) => send('delta', { text }),
      });
      send('done', { message: out.message });
    } catch (e) {
      send('error', { error: e instanceof HttpError ? e.message : 'Something went wrong talking to Hermes' });
      if (!(e instanceof HttpError)) req.log?.error?.(e);
    }
    res.end();
  });

  // ---- F-69: Common n8n <-> Hermes API/Webhook framework ----
  app.post('/api/hermes/webhook/run', async (req) => {
    owner(req);
    const access = webhookAccess(req);
    const body = req.body || {};
    const prompt = body.prompt ?? body.message;
    const callbackUrl = body.callbackUrl ? validHttpUrl(body.callbackUrl) : null;
    if (body.callbackUrl && !callbackUrl) throw badRequest('callbackUrl must be a valid http(s) URL without credentials');

    const result = await runWebhookAgent(
      db,
      {
        agent: body.agent || null,
        prompt,
        context: body.context ?? null,
        system: body.system || null,
        json: body.json === true,
        autoApprove: body.autoApprove === true,
      },
      { actor: access.actor, fetchImpl, env },
    );

    let callback = null;
    if (callbackUrl) {
      try {
        const cbRes = await fetchImpl(callbackUrl.href, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-nectaros-actor': access.actor },
          body: JSON.stringify(result),
          signal: AbortSignal.timeout(10000),
          redirect: 'error',
        });
        callback = { ok: cbRes.ok, status: cbRes.status };
      } catch (err) {
        callback = { ok: false, error: err.message };
      }
    }

    await audit(db, {
      actor: access.actor,
      action: 'webhook-run',
      recordType: 'hermes',
      recordId: result.agent,
      after: { prompt: String(prompt || '').slice(0, 200), callbackUrl: callbackUrl?.href || null },
    });

    return callback ? { ...result, callback } : result;
  });

  app.post('/api/hermes/webhook/store', async (req, reply) => {
    owner(req);
    const access = webhookAccess(req);
    const body = req.body || {};
    const type = String(body.resource || '').trim();
    if (!type) throw badRequest('resource is required');
    resource(type);
    const data = body.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw badRequest('data must be an object');
    const id = body.id ? String(body.id).trim() : null;

    if (id) {
      let existing = null;
      try {
        existing = await getRecord(db, type, id, { access });
      } catch (err) {
        if (!(err instanceof HttpError) || err.status !== 404) throw err;
      }
      if (existing) {
        const record = await updateRecord(db, type, id, data, { access });
        return { action: 'updated', resource: type, record };
      }
      const record = await createRecord(db, type, { ...data, id }, { access });
      reply.code(201);
      return { action: 'created', resource: type, record };
    }

    const record = await createRecord(db, type, data, { access });
    reply.code(201);
    return { action: 'created', resource: type, record };
  });

  app.get('/api/hermes/webhook/query', async (req) => {
    owner(req);
    const access = webhookAccess(req);
    const { resource: type, ...query } = req.query || {};
    if (!type) throw badRequest('resource query parameter is required');
    const records = await listRecords(db, String(type).trim(), query, { access });
    return { resource: String(type).trim(), count: records.length, records };
  });

  // ---- F-90: Calendar sync for viewings and tasks ----
  app.get('/api/calendar/sync-payload', async (req) => {
    owner(req);
    return calendarSyncPayload(db, {
      baseUrl: baseOf(req, env),
      days: req.query.days ? Number(req.query.days) : 90,
      includeCompleted: req.query.includeCompleted === 'true',
    });
  });

  app.post('/api/calendar/n8n-sync', async (req) => {
    owner(req);
    const access = webhookAccess(req);
    const body = req.body || {};
    const baseUrl = baseOf(req, env);
    if (body.dryRun === true) {
      return {
        dryRun: true,
        payload: await calendarSyncPayload(db, { baseUrl, days: body.days ? Number(body.days) : 90 }),
      };
    }
    return pushCalendarSync(db, {
      webhookUrl: body.webhookUrl || null,
      baseUrl,
      days: body.days ? Number(body.days) : 90,
      fetchImpl,
      actor: access.actor,
    });
  });

  // ---- F-80: Built-in reverse proxy for n8n iframe (strips framing blocks, accepts self-signed LAN TLS) ----
  const handleN8nProxy = async (req, reply) => {
    owner(req);
    const wf = (await setting(db, 'workflows')) || {};
    const configured = workflowUrl(wf.url) || DEFAULT_N8N_URL;
    const base = new URL(configured);
    const suffix = String(req.params['*'] || '').replace(/^\/+/, '');
    const qsIdx = req.url.indexOf('?');
    const qs = qsIdx >= 0 ? req.url.slice(qsIdx) : '';
    const target = new URL(suffix + qs, base.href.endsWith('/') ? base.href : base.href + '/');

    const fwdHeaders = { ...req.headers };
    delete fwdHeaders.host;
    delete fwdHeaders.authorization;
    delete fwdHeaders.connection;
    delete fwdHeaders['content-length'];
    delete fwdHeaders['accept-encoding'];
    fwdHeaders.host = target.host;

    let bodyBuf = null;
    if (req.body !== undefined && req.body !== null && !['GET', 'HEAD'].includes(req.method.toUpperCase())) {
      bodyBuf = Buffer.isBuffer(req.body)
        ? req.body
        : typeof req.body === 'string'
          ? Buffer.from(req.body)
          : Buffer.from(JSON.stringify(req.body));
    }

    let upstream;
    try {
      upstream = await proxyRequest(target, req.method, fwdHeaders, bodyBuf);
    } catch (err) {
      throw new HttpError(502, `Could not reach n8n at ${base.origin}: ${err.message}`);
    }

    reply.code(upstream.status);
    for (const [k, v] of Object.entries(upstream.headers)) {
      const key = k.toLowerCase();
      if (['x-frame-options', 'content-security-policy', 'content-security-policy-report-only', 'transfer-encoding', 'content-length', 'connection'].includes(key)) {
        continue;
      }
      if (key === 'location' && typeof v === 'string') {
        if (v.startsWith(base.origin)) {
          reply.header(k, '/api/hermes/n8n-proxy' + v.slice(base.origin.length));
        } else if (v.startsWith('/')) {
          reply.header(k, '/api/hermes/n8n-proxy' + v);
        } else {
          reply.header(k, v);
        }
        continue;
      }
      reply.header(k, v);
    }
    return reply.send(upstream.body);
  };

  app.all('/api/hermes/n8n-proxy', handleN8nProxy);
  app.all('/api/hermes/n8n-proxy/*', handleN8nProxy);
}
