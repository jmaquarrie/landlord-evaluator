// Logs of the last 24 hours (#/history/logs): what people pressed in the app, every request to the
// server, background jobs, calls to other services, saved changes and AI calls, in one list.
// Never kept: what was typed or sent (only field names), passwords, tokens or keys.
import diagnostics from 'node:diagnostics_channel';
import { sanitizeValue } from './history.js';

export const KEEP_HOURS = 24;
export const LOG_SOURCES = ['app', 'server', 'job', 'service', 'mcp', 'change', 'ai'];
const LEVELS = ['info', 'warning', 'error'];
const SECRET = /pass|token|secret|cookie|auth|api_?key|^(code|state|sig|signature|file)$/i;
const MAX_WAITING = 2000;

const short = (v, n) => String(v ?? '').slice(0, n);
/** A web address without anything that could be a key: Telegram and push services put theirs in the path. */
export const safePath = (path) => String(path || '/').split('?')[0].split('/').map((s) => (s.length > 24 || s.includes(':') ? '…' : s)).join('/');
export const safeQuery = (query) => Object.fromEntries(Object.entries(query || {}).map(([k, v]) => [k, SECRET.test(k) ? '[hidden]' : short(v, 200)]));

/** Keeps entries for a moment, then saves them together, so logging never slows a request down. */
export function createLogs(db) {
  let waiting = [];
  let timer = null;
  let closed = false;
  let saving = Promise.resolve();
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    const rows = waiting;
    waiting = [];
    if (rows.length) {
      // A log that can't be saved must never break the thing it describes.
      saving = saving.then(() => db.query(
        `INSERT INTO app_logs (at, source, level, message, actor, ms, details)
         SELECT (r->>'at')::timestamptz, r->>'source', r->>'level', r->>'message', r->>'actor', (r->>'ms')::int, COALESCE(r->'details', '{}')
         FROM jsonb_array_elements($1::jsonb) r`, [JSON.stringify(rows).replaceAll('\\u0000', '')])).catch(() => {});
    }
    return saving;
  };
  return {
    add({ at, source = 'server', level = 'info', message, actor = null, ms = null, details = {} }) {
      if (closed || waiting.length >= MAX_WAITING) return;
      waiting.push({ at: at || new Date().toISOString(), source, level, message: short(message, 500), actor: actor && short(actor, 80), ms: ms === null ? null : Math.round(ms), details });
      timer ||= setTimeout(flush, 2000);
      timer.unref?.();
    },
    flush,
    async close() { await flush(); closed = true; },
  };
}

export const purgeLogs = (db) => db.query(`DELETE FROM app_logs WHERE at < now() - interval '${KEEP_HOURS} hours'`);

/** Entries sent by someone's browser. Who sent them comes from their sign-in, never from the entry. */
export function appEntries(body, actor, now = Date.now()) {
  return (Array.isArray(body?.entries) ? body.entries : []).slice(0, 100).filter((e) => e && typeof e.message === 'string' && e.message).map((e) => {
    const at = Date.parse(e.at);
    const d = e.details && typeof e.details === 'object' && !Array.isArray(e.details) ? e.details : {};
    return {
      at: new Date(at <= now && at > now - KEEP_HOURS * 3600000 ? at : now).toISOString(),
      source: 'app', level: LEVELS.includes(e.level) ? e.level : 'info', message: e.message, actor,
      ms: Number.isFinite(e.ms) && e.ms >= 0 && e.ms < 1e8 ? e.ms : null,
      details: Object.fromEntries(Object.entries(d).slice(0, 12).map(([k, v]) => [short(k, 40), SECRET.test(k) ? '[hidden]' : typeof v === 'number' ? v : short(v, 4000)])),
    };
  });
}

/** Newest first. Saved changes and AI calls are read from their own permanent tables. */
export async function listLogs(db, { source, level, q, before, limit = 100 } = {}) {
  const params = [];
  const p = (v) => `$${params.push(v)}`;
  const where = [];
  if (LOG_SOURCES.includes(source)) where.push(`source = ${p(source)}`);
  if (level === 'problems') where.push("level <> 'info'");
  if (q) {
    const like = p(`%${short(q, 100).replace(/[\\%_]/g, '\\$&')}%`);
    where.push(`(message ILIKE ${like} OR actor ILIKE ${like} OR details::text ILIKE ${like})`);
  }
  const [at, id] = String(before || '').split('|');
  if (id && Number.isFinite(Date.parse(at))) where.push(`(at, id) < (${p(at)}::timestamptz, ${p(id)})`);
  const n = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const recent = `at > now() - interval '${KEEP_HOURS} hours'`;
  const { rows } = await db.query(`
    SELECT *, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM (
      SELECT 'l' || id AS id, at, source, level, message, actor, ms, details FROM app_logs WHERE ${recent}
      UNION ALL
      SELECT 'c' || id, at, 'change', 'info', replace(action, '_', ' ') || ' ' || replace(record_type, '_', ' '), actor, NULL,
        jsonb_strip_nulls(jsonb_build_object('record', record_type, 'recordId', record_id, 'before', before, 'after', after)) FROM audit_log WHERE ${recent}
      UNION ALL
      SELECT 'm' || id, at, 'ai', CASE WHEN ok THEN 'info' ELSE 'error' END, 'AI: ' || replace(job, '-', ' '), actor, NULL,
        jsonb_strip_nulls(jsonb_build_object('model', model, 'provider', provider, 'wordsIn', prompt_tokens, 'wordsOut', completion_tokens, 'costGbp', cost_gbp, 'note', note)) FROM ai_usage WHERE ${recent}
    ) x ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, id DESC LIMIT ${n + 1}`, params);
  const items = rows.slice(0, n).map(({ cursor_at: _c, ...r }) => ({ ...r, details: ['change', 'ai'].includes(r.source) ? sanitizeValue(r.details) : r.details }));
  const last = rows[n - 1];
  return { items, next: rows.length > n ? `${last.cursor_at}|${last.id}` : null, keepHours: KEEP_HOURS };
}

const elapsed = (from) => performance.now() - from;

/** Logs every API request and every request this server makes to another service. */
export function watchServer(app, logs) {
  app.addHook('onRequest', async (req) => { req.startedAt = performance.now(); });
  app.addHook('onSend', async (req, reply, payload) => {
    if (reply.statusCode >= 400 && typeof payload === 'string' && payload.length < 20000) {
      try { req.failure = JSON.parse(payload).error; } catch { /* not ours */ }
    }
  });
  app.addHook('onResponse', async (req, reply) => {
    const path = (req.routeOptions?.url || safePath(req.url)).replace(':type', req.params?.type || ':type');
    if (!/^\/(api|webhooks)\//.test(req.url) || ['/api/logs', '/api/health'].includes(path)) return;
    const status = reply.statusCode;
    const body = req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? Object.keys(req.body).slice(0, 40).map((k) => short(k, 60)) : [];
    logs.add({
      source: 'server', level: status >= 500 ? 'error' : status >= 400 ? 'warning' : 'info',
      message: `${req.method} ${path}${status >= 400 ? `: ${req.failure || `failed (${status})`}` : ''}`,
      actor: req.access?.actor || null, ms: elapsed(req.startedAt),
      details: {
        status, request: req.id,
        ...(Object.keys(req.params || {}).length ? { address: safeQuery(req.params) } : {}),
        ...(Object.keys(req.query || {}).length ? { query: safeQuery(req.query) } : {}),
        ...(body.length ? { fieldsSent: body } : {}),
        ...(req.crash ? { stack: short(req.crash.stack || req.crash, 6000) } : {}),
      },
    });
  });

  const started = new WeakMap();
  const outward = (request, level, more) => {
    const host = String(request.origin || '').replace(/^https?:\/\//, '');
    logs.add({ source: 'service', level, message: `${request.method} ${host}${safePath(request.path)}${level === 'info' ? '' : `: failed (${more.status || more.error})`}`,
      actor: 'server', ms: started.has(request) ? elapsed(started.get(request)) : null, details: { host, ...more } });
  };
  const heard = {
    'undici:request:create': ({ request }) => started.set(request, performance.now()),
    'undici:request:headers': ({ request, response }) => outward(request, response.statusCode >= 500 ? 'error' : response.statusCode >= 400 ? 'warning' : 'info', { status: response.statusCode }),
    'undici:request:error': ({ request, error }) => outward(request, 'error', { error: short(error?.code || error?.message || error, 300) }),
  };
  for (const [name, fn] of Object.entries(heard)) diagnostics.subscribe(name, fn);
  app.addHook('onClose', async () => {
    for (const [name, fn] of Object.entries(heard)) diagnostics.unsubscribe(name, fn);
    await logs.close();
  });
}

/** Server log lines from background jobs. Lines about one request are already covered above. */
export const jobLogger = (logs) => ({
  hooks: {
    logMethod(args, method, level) {
      const [first, second] = args;
      const text = typeof first === 'string' ? first : second || first?.err?.message || first?.message;
      if (text && level >= 30 && !this.bindings().reqId && !first?.req && !first?.res) {
        const err = first instanceof Error ? first : first?.err;
        logs.add({ source: 'job', level: level >= 50 ? 'error' : level >= 40 ? 'warning' : 'info', message: text, actor: 'server', details: err?.stack ? { stack: short(err.stack, 6000) } : {} });
      }
      return method.apply(this, args);
    },
  },
});
