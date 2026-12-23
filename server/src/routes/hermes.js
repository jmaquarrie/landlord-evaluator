// Hermes chat (owner only; the agent can see the whole portfolio through its MCP connector).
//   GET    /api/hermes/config                  connections (no keys), chosen agent, settings
//   PUT    /api/hermes/connections/:id/key     { key } save or clear (empty) a connection's API key
//   POST   /api/hermes/connections/:id/test    does it answer?
//   GET    /api/hermes/agents                  every agent each connection lists (/v1/models)
//   GET    /api/hermes/setup                   lines to paste into Hermes (.env, config.yaml)
//   GET    /api/hermes/conversations           recent chats
//   GET    /api/hermes/conversations/:id       one chat with its messages (?recent=1 last 24 hours, ?before=<message id> the 20 before it)
//   PATCH  /api/hermes/conversations/:id       { title }
//   DELETE /api/hermes/conversations/:id
//   POST   /api/hermes/chat                    { conversationId?, message, context?, agent?, files? } files: IDs from POST /api/attachments/chat/pending
//          Streams Server-Sent Events: "start" {conversationId}, "delta" {text}, "step" {label},
//          "card" {card}, "done" {message}, "error" {error}
//   POST   /api/hermes/conversations/:id/stop  stop working on an answer (a person only)
//   POST   /api/hermes/actions/:id/undo        put back one thing the assistant did (a person only)
//   PUT    /api/hermes/emails/:id              { to, subject, body, mailbox } edit a drafted email (a person only)
import { googleCalendars, takeCalendars, takeEvents } from '../domain/googleCalendars.js';
import http from 'node:http';
import https from 'node:https';
import { requestPublish, saveAgent, workshopStatus } from '../domain/workshop.js';
import { WORKSHOP_RESOURCE } from '../domain/resources.js';
import { forbidden, requireOwner } from '../domain/access.js';
import { HttpError, badRequest } from '../domain/errors.js';
import { audit } from '../domain/audit.js';
import { dropChatFiles, dropUnsentFiles } from '../domain/assistantFiles.js';
import { setting } from '../domain/settings.js';
import { createRecord, getRecord, listRecords, resource, updateRecord } from '../domain/records.js';
import { calendarSyncPayload, pushCalendarSync } from '../domain/calendar.js';
import {
  workshopInventory, chat, connections, getConversation, hermesSettings, listAgents,
  listConversations, runWebhookAgent, stopChat, setKey, setupSnippet, testConnection,
} from '../domain/hermes.js';
import { editEmail, undoAction } from '../domain/assistant.js';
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

function isLocalOrPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.internal')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

function proxyRequest(targetUrl, method, headers, bodyBuf) {
  return new Promise((resolve, reject) => {
    const mod = targetUrl.protocol === 'https:' ? https : http;
    const req = mod.request(
      targetUrl,
      {
        method,
        headers,
        // Allow self-signed TLS certificates ONLY when n8n_url points to a local/RFC1918 host (F-80, F-118)
        rejectUnauthorized: !isLocalOrPrivateHost(targetUrl.hostname),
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

export default async function hermesRoutes(app, { db, storage = null, fetchImpl = fetch, env = process.env }) {
  const owner = (req) => requireOwner(accessOf(req));
  const personOnly = (req) => {
    owner(req);
    if (accessOf(req).automation) throw forbidden('Sign in to do this.');
  };

  app.get('/api/hermes/config', async (req) => {
    owner(req);
    const s = await hermesSettings(db);
    return { connections: await connections(db, env), agent: s.agent, historyMessages: s.historyMessages, sendPageContext: s.sendPageContext, systemPrompt: s.systemPrompt };
  });

  app.put('/api/hermes/connections/:id/key', async (req) => {
    personOnly(req);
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
    return getConversation(db, req.params.id, { recent: req.query.recent === '1', before: req.query.before ? String(req.query.before) : null });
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
    await dropChatFiles(db, storage, row.id);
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
        actor: actorOf(req), fetchImpl, env, storage,
        // Only a signed-in person's own message can change records.
        act: !accessOf(req).automation, log: (e) => req.log?.error?.(e),
        onStep: (label) => send('step', { label }),
        onCard: (card) => send('card', { card }),
        onStart: (c) => send('start', { conversationId: c.id, title: c.title, agent: c.agent }),
        onDelta: (text) => send('delta', { text }),
      });
      send('done', { message: out.message });
      if (body.files?.length) await dropUnsentFiles(db, storage).catch((e) => req.log?.error?.(e));
    } catch (e) {
      send('error', { error: e instanceof HttpError ? e.message : 'Something went wrong talking to Hermes' });
      if (!(e instanceof HttpError)) req.log?.error?.(e);
    }
    res.end();
  });

  app.post('/api/hermes/conversations/:id/stop', async (req) => {
    personOnly(req);
    return stopChat(req.params.id);
  });
  app.post('/api/hermes/actions/:id/undo', async (req) => {
    personOnly(req);
    return undoAction(db, req.params.id, { actor: actorOf(req), storage });
  });
  // Saves the owner's edits to a drafted email. Sending it is POST /api/approvals/:id/decide.
  app.put('/api/hermes/emails/:id', async (req) => {
    personOnly(req);
    const { to, subject, body, mailbox } = req.body || {};
    return editEmail(db, req.params.id, { to, subject, body, mailbox }, { actor: actorOf(req) });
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

  // Google calendars coming in, posted by n8n (domain/googleCalendars.js).
  app.post('/api/calendar/google/calendars', async (req) => { owner(req); return takeCalendars(db, req.body || {}); });
  app.post('/api/calendar/google/events', { bodyLimit: 25 * 1024 * 1024 }, async (req) => { owner(req); return takeEvents(db, req.body || {}, { actor: webhookAccess(req).actor }); });
  app.get('/api/calendar/google', async (req) => { owner(req); return googleCalendars(db); });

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

  const n8nCookieString = (req, value, maxAge) => {
    const isHttps = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
    return [
      `nectar_n8n_session=${encodeURIComponent(value)}`,
      'Path=/api/hermes/n8n-proxy',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAge}`,
      ...(isHttps ? ['Secure'] : []),
    ].join('; ');
  };

  app.post('/api/hermes/n8n-proxy/session', async (req, reply) => {
    owner(req);
    if (accessOf(req).automation) throw forbidden('Sign in as the owner to open the workflow editor.');
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;
    if (!bearer) return { ok: true, cookie: false };
    reply.header('set-cookie', n8nCookieString(req, bearer, 3600));
    return { ok: true, cookie: true };
  });

  app.delete('/api/hermes/n8n-proxy/session', async (req, reply) => {
    owner(req);
    reply.header('set-cookie', n8nCookieString(req, '', 0));
    return { ok: true };
  });

  const rewriteProxyHtml = (html) => {
    let out = String(html || '');
    const proxyBase = '/api/hermes/n8n-proxy/';
    if (/<base\s+href=["'][^"']*["'][^>]*>/i.test(out)) {
      out = out.replace(/<base\s+href=["']\/["']([^>]*)>/i, `<base href="${proxyBase}"$1>`);
    } else if (/<head[^>]*>/i.test(out)) {
      out = out.replace(/<head([^>]*)>/i, `<head$1><base href="${proxyBase}">`);
    }
    out = out.replace(/\b(href|src|action)=(["'])\/(?!\/|api\/hermes\/n8n-proxy\/)/gi, `$1=$2${proxyBase}`);
    return out;
  };

  // ---- F-80 / F-118: Built-in reverse proxy for n8n iframe (strips framing blocks, accepts self-signed LAN TLS) ----
  const handleN8nProxy = async (req, reply) => {
    owner(req);
    const wf = (await setting(db, 'workflows')) || {};
    const rawUrl = String(wf.url ?? wf.n8n_url ?? env?.N8N_URL ?? '').trim();
    if (!rawUrl) {
      const msg = 'n8n editor URL is not configured. Open Settings > Workflows to set your n8n address.';
      if (String(req.headers.accept || '').includes('text/html')) {
        reply.code(400).type('text/html; charset=utf-8');
        return `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;padding:2rem;color:#0f172a"><h2>n8n not configured</h2><p>${msg}</p></body></html>`;
      }
      throw badRequest(msg);
    }
    const configured = workflowUrl(rawUrl);
    if (!configured) {
      throw badRequest('Configured n8n URL in Settings > Workflows is invalid. Use http:// or https:// without credentials or query parameters.');
    }
    const base = new URL(configured);
    const suffix = String(req.params['*'] || '').replace(/^\/+/, '');
    const qsIdx = req.url.indexOf('?');
    const qs = qsIdx >= 0 ? req.url.slice(qsIdx) : '';
    const target = new URL(suffix + qs, base.href.endsWith('/') ? base.href : base.href + '/');
    // Only ever n8n itself. A full address here would show another site as if it were this app.
    if (target.origin !== base.origin) throw badRequest('That address is not part of the workflow editor.');

    const fwdHeaders = { ...req.headers };
    delete fwdHeaders.host;
    delete fwdHeaders.authorization;
    delete fwdHeaders.connection;
    delete fwdHeaders['content-length'];
    delete fwdHeaders['accept-encoding'];
    if (fwdHeaders.cookie) {
      const kept = String(fwdHeaders.cookie)
        .split(';')
        .map((p) => p.trim())
        .filter((p) => p && !p.startsWith('nectar_n8n_session='))
        .join('; ');
      if (kept) fwdHeaders.cookie = kept;
      else delete fwdHeaders.cookie;
    }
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
    let contentType = '';
    for (const [k, v] of Object.entries(upstream.headers)) {
      const key = k.toLowerCase();
      if (['x-frame-options', 'content-security-policy', 'content-security-policy-report-only', 'transfer-encoding', 'content-length', 'connection'].includes(key)) {
        continue;
      }
      if (key === 'content-type') contentType = String(Array.isArray(v) ? v[0] : v || '').toLowerCase();
      if (key === 'location') {
        const loc = String(Array.isArray(v) ? v[0] : v || '');
        if (loc.startsWith(base.origin)) {
          reply.header(k, '/api/hermes/n8n-proxy' + loc.slice(base.origin.length));
        } else if (loc.startsWith('/')) {
          reply.header(k, '/api/hermes/n8n-proxy' + loc);
        } else if (!/^https?:\/\//i.test(loc)) {
          reply.header(k, '/api/hermes/n8n-proxy/' + loc.replace(/^\.?\//, ''));
        } else {
          reply.header(k, loc);
        }
        continue;
      }
      if (key === 'set-cookie') {
        const list = (Array.isArray(v) ? v : [v]).map((c) =>
          String(c)
            .replace(/;\s*Domain=[^;]*/gi, '')
            .replace(/;\s*Path=\/([^;]*)/gi, '; Path=/api/hermes/n8n-proxy/$1'),
        );
        reply.header(k, list);
        continue;
      }
      reply.header(k, v);
    }
    if (contentType.includes('text/html') && upstream.body?.length) {
      return reply.send(rewriteProxyHtml(upstream.body.toString('utf8')));
    }
    return reply.send(upstream.body);
  };

  app.all('/api/hermes/n8n-proxy', handleN8nProxy);
  app.all('/api/hermes/n8n-proxy/*', handleN8nProxy);
}
