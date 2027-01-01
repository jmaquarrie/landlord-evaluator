// FreeAgent: OAuth per entity, bank account and transaction import, and matching the letting
// agent's lump-sum payments to posted statements. Read-only towards FreeAgent for now: nothing is
// written to your books from here.
// API docs: https://dev.freeagent.com/docs (OAuth, bank_accounts, bank_transactions, company).
import { randomBytes } from 'node:crypto';
import { badRequest, HttpError, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { audit } from './audit.js';
import { open, seal } from './secrets.js';
import { setting } from './settings.js';
import { splitByEntity } from './statements.js';
import { mirrorExplanations } from './freeagentMirror.js';
import { taxYearOf } from './reports.js';

const HOSTS = { live: 'https://api.freeagent.com', sandbox: 'https://api.sandbox.freeagent.com' };
const UA = 'NectarOS (self-hosted)';

/** Settings from the environment. Returns null if FreeAgent is not set up. */
export function freeagentConfig(env = process.env) {
  if (!env.FREEAGENT_CLIENT_ID || !env.FREEAGENT_CLIENT_SECRET || !env.FREEAGENT_REDIRECT_URI) return null;
  return {
    clientId: env.FREEAGENT_CLIENT_ID,
    clientSecret: env.FREEAGENT_CLIENT_SECRET,
    redirectUri: env.FREEAGENT_REDIRECT_URI,
    environment: env.FREEAGENT_ENV === 'sandbox' ? 'sandbox' : 'live',
  };
}

const basic = (cfg) => `Basic ${Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64')}`;

/** Step 1: the address to send the person to, to approve access for one entity. */
export async function authorizeUrl(db, cfg, entityId) {
  if (!cfg) throw badRequest('FreeAgent is not set up on the server (FREEAGENT_CLIENT_ID, FREEAGENT_CLIENT_SECRET, FREEAGENT_REDIRECT_URI)');
  const entity = (await db.query('SELECT id FROM entities WHERE id = $1', [entityId])).rows[0];
  if (!entity) throw notFound('Entity not found');
  const state = randomBytes(24).toString('hex');
  await db.query("DELETE FROM freeagent_oauth_states WHERE created_at < now() - interval '1 hour'");
  await db.query('INSERT INTO freeagent_oauth_states (state, entity_id) VALUES ($1, $2)', [state, entityId]);
  const q = new URLSearchParams({ client_id: cfg.clientId, response_type: 'code', redirect_uri: cfg.redirectUri, state });
  return `${HOSTS[cfg.environment]}/v2/approve_app?${q}`;
}

async function tokenRequest(cfg, body, fetchImpl) {
  const res = await fetchImpl(`${HOSTS[cfg.environment]}/v2/token_endpoint`, {
    method: 'POST',
    headers: { authorization: basic(cfg), 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'user-agent': UA },
    body: new URLSearchParams(body).toString(),
  });
  if (!res.ok) throw new HttpError(502, `FreeAgent refused the sign-in (${res.status})`);
  return res.json();
}

/** Step 2: FreeAgent sends the person back with a code. Swap it for tokens and save them. */
export async function completeAuthorization(db, cfg, { code, state }, { fetchImpl = fetch, actor = 'owner' } = {}) {
  if (!cfg) throw badRequest('FreeAgent is not set up on the server');
  const row = (await db.query(
    "DELETE FROM freeagent_oauth_states WHERE state = $1 AND created_at > now() - interval '1 hour' RETURNING entity_id",
    [String(state || '')],
  )).rows[0];
  if (!row) throw badRequest('This FreeAgent sign-in link has expired. Start again from Settings.');
  if (!code) throw badRequest('FreeAgent did not send an approval code');
  const tokens = await tokenRequest(cfg, { grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri }, fetchImpl);
  const expires = new Date(Date.now() + (Number(tokens.expires_in) || 3600) * 1000).toISOString();
  await db.query(
    `INSERT INTO freeagent_connections (entity_id, environment, access_token, refresh_token, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (entity_id) DO UPDATE SET environment = $2, access_token = $3, refresh_token = $4, expires_at = $5,
       connected_at = now(), last_error = NULL`,
    [row.entity_id, cfg.environment, seal(tokens.access_token), seal(tokens.refresh_token), expires],
  );
  const client = await clientFor(db, cfg, row.entity_id, { fetchImpl });
  const company = (await client.get('/v2/company')).company || {};
  await db.query('UPDATE freeagent_connections SET company_name = $2, company_type = $3, subdomain = $4 WHERE entity_id = $1',
    [row.entity_id, company.name || null, company.type || null, company.subdomain || null]);
  await audit(db, { actor, action: 'freeagent-connect', recordType: 'entity', recordId: row.entity_id, after: { company: company.name, type: company.type } });
  return { entity_id: row.entity_id, company_name: company.name || null, company_type: company.type || null };
}

/** Forget an entity's tokens. Revoke the app in FreeAgent's settings too. */
export async function disconnect(db, entityId) {
  const { rows } = await db.query('DELETE FROM freeagent_connections WHERE entity_id = $1 RETURNING entity_id', [entityId]);
  return rows.length > 0;
}

/** When FreeAgent gives no reason: what is missing and what to press. */
const whyNot = (status) => `${status === 403 ? 'FreeAgent refused. Whoever connected it needs full access: connect again in Settings › Finance'
  : status === 404 ? 'FreeAgent has nothing here for this company. Check it has an accounting period for these dates, then press Refresh'
    : status === 429 ? 'FreeAgent has had too many requests. Wait a minute, then press Refresh'
      : 'FreeAgent isn’t answering. Wait a few minutes, then press Refresh'} (code ${status}).`;

/** The words FreeAgent gave for refusing: usually { errors: { error: { message } } } or a list, else whatever text it sent. */
function reasonIn(text) {
  let body;
  try { body = JSON.parse(text); } catch { return /<\w/.test(text) ? '' : text.trim().slice(0, 200); }
  const words = (x) => (typeof x === 'string' ? [x] : x && typeof x === 'object' ? (x.message ? [x.message] : Object.values(x)).flatMap(words) : []);
  return words(body?.errors ?? body?.error_description ?? body?.error ?? body).join('. ').slice(0, 200);
}

/** An API client for one entity, refreshing the access token when it is about to run out. */
export async function clientFor(db, cfg, entityId, { fetchImpl = fetch } = {}) {
  if (!cfg) throw badRequest('FreeAgent is not set up on the server');
  const conn = (await db.query('SELECT * FROM freeagent_connections WHERE entity_id = $1', [entityId])).rows[0];
  if (!conn) throw badRequest('This entity is not connected to FreeAgent');
  let token = open(conn.access_token);
  if (new Date(conn.expires_at).getTime() - Date.now() < 60_000) {
    const t = await tokenRequest(cfg, { grant_type: 'refresh_token', refresh_token: open(conn.refresh_token) }, fetchImpl);
    token = t.access_token;
    await db.query('UPDATE freeagent_connections SET access_token = $2, refresh_token = $3, expires_at = $4 WHERE entity_id = $1', [
      entityId, seal(t.access_token), seal(t.refresh_token || open(conn.refresh_token)),
      new Date(Date.now() + (Number(t.expires_in) || 3600) * 1000).toISOString(),
    ]);
  }
  const base = HOSTS[conn.environment];
  const get = async (pathOrUrl, query) => {
    const url = new URL(pathOrUrl.startsWith('http') ? pathOrUrl : `${base}${pathOrUrl}`);
    if (!url.href.startsWith(base)) throw new Error('Refusing to call a non-FreeAgent address');
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, v);
    const res = await fetchImpl(url.href, { headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': UA } });
    if (res.status === 401) throw new HttpError(502, 'FreeAgent access was revoked. Connect again in Settings.');
    if (!res.ok) {
      const why = reasonIn(typeof res.text === 'function' ? await res.text().catch(() => '') : '');
      throw Object.assign(new HttpError(502, why ? `FreeAgent replied ${res.status}: ${why}` : whyNot(res.status)), { upstream: res.status });
    }
    return res.json();
  };
  // FreeAgent pages lists with page/per_page (100 max).
  const all = async (path, key, query = {}) => {
    const out = [];
    for (let page = 1; page <= 200; page++) {
      const body = await get(path, { ...query, page, per_page: 100 });
      const items = body[key] || [];
      out.push(...items);
      if (items.length < 100) break;
    }
    return out;
  };
  // Writes are made by approved items (see freeagentBooks.js) or by the owner's own click
  // (invoices.js); the caller checks which.
  const send = async (method, path, body) => {
    const url = new URL(path.startsWith('http') ? path : `${base}${path}`);
    if (!url.href.startsWith(base)) throw new Error('Refusing to call a non-FreeAgent address');
    const res = await fetchImpl(url.href, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json', 'user-agent': UA },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (res.status === 401) throw new HttpError(502, 'FreeAgent access was revoked. Connect again in Settings.');
    const text = typeof res.text === 'function' ? await res.text() : JSON.stringify(await res.json());
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      const why = json?.errors ? JSON.stringify(json.errors).slice(0, 300) : text.slice(0, 300);
      throw new HttpError(502, `FreeAgent refused it (${res.status})${why ? `: ${why}` : ''}`);
    }
    return { location: res.headers?.get?.('location') || null, body: json };
  };
  const post = (path, body) => send('POST', path, body);
  const put = (path, body) => send('PUT', path, body);
  const remove = (path) => send('DELETE', path);
  return { get, all, post, put, remove };
}

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Pull bank accounts and transactions for one entity into the review list, then match. */
export async function syncEntity(db, cfg, entityId, { fetchImpl = fetch, fromDate, actor = 'owner' } = {}) {
  const conn = (await db.query('SELECT * FROM freeagent_connections WHERE entity_id = $1', [entityId])).rows[0];
  if (!conn) throw badRequest('This entity is not connected to FreeAgent');
  try {
    const client = await clientFor(db, cfg, entityId, { fetchImpl });
    const accounts = await client.all('/v2/bank_accounts', 'bank_accounts');
    const insertedIds = [];
    let added = 0;
    const firstDay = `${taxYearOf(today()).startYear - 1}-04-06`;
    // First fetch: from the start of last tax year. Later: the last 60 days, as FreeAgent lines are
    // often explained (or re-explained) weeks after they arrive. "Fetch all" passes fromDate.
    const deep = !conn.full_books_check || conn.full_books_check <= addDays(today(),-30);
    const from = fromDate || (!deep && conn.last_sync_at && conn.books_from ? addDays(new Date(conn.last_sync_at).toISOString().slice(0, 10), -60) : firstDay);
    for (const a of accounts) {
      const acc = (await db.query(
        `INSERT INTO bank_accounts (id, entity_id, external_url, name, account_type, currency, current_balance)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (external_url) DO UPDATE SET name = $4, account_type = $5, currency = $6, current_balance = $7, updated_at = now()
         RETURNING id`,
        [newId(), entityId, a.url, a.name || a.bank_name || 'Bank account', a.type || null, a.currency || null,
          a.current_balance != null && String(a.current_balance).trim() && Number.isFinite(Number(a.current_balance)) ? Number(a.current_balance) : null],
      )).rows[0];
      const txs = await client.all('/v2/bank_transactions', 'bank_transactions', { bank_account: a.url, from_date: from, to_date: today() });
      for (let i = 0; i < txs.length; i += 250) {
        const chunk = txs.slice(i, i + 250);
        const ids = chunk.map(() => newId());
        const urls = chunk.map((t) => t.url);
        const dates = chunk.map((t) => t.dated_on);
        const amounts = chunk.map((t) => Number(t.amount));
        const descs = chunk.map((t) => t.full_description || t.description || null);
        const unexp = chunk.map((t) => (t.unexplained_amount !== undefined ? Number(t.unexplained_amount) : null));
        const explained = chunk.map((t) => t.unexplained_amount !== undefined && Math.abs(Number(t.unexplained_amount)) < 0.005);
        const { rows: upserted } = await db.query(
          `INSERT INTO bank_transactions (id, entity_id, bank_account_id, external_url, dated_on, amount, description, unexplained_amount, fa_explained)
           SELECT v.id, $1, $2, v.url, v.dated_on, v.amount, v.description, v.unexp, v.explained
           FROM unnest($3::text[], $4::text[], $5::date[], $6::numeric[], $7::text[], $8::numeric[], $9::boolean[])
             AS v(id, url, dated_on, amount, description, unexp, explained)
           ON CONFLICT (external_url) DO UPDATE SET
             dated_on = EXCLUDED.dated_on,
             amount = EXCLUDED.amount,
             description = EXCLUDED.description,
             unexplained_amount = EXCLUDED.unexplained_amount,
             fa_explained = EXCLUDED.fa_explained,
             fetched_at = now()
           RETURNING id, (xmax = 0) AS inserted`,
          [entityId, acc.id, ids, urls, dates, amounts, descs, unexp, explained],
        );
        for (const row of upserted) {
          if (row.inserted) { insertedIds.push(row.id); added++; }
        }
      }
    }
    const books = await mirrorExplanations(db, client, entityId, { accounts, from, to: today(), fetchImpl, cfg, actor });
    await db.query('UPDATE freeagent_connections SET last_sync_at = now(), last_error = NULL, books_note = $2::text, books_from = CASE WHEN $2::text IS NULL AND (books_from IS NOT NULL OR $4) THEN least(books_from, $3::date) ELSE books_from END WHERE entity_id = $1', [entityId, books.books_note, from, from <= firstDay]);
    if (!books.books_note && from<=firstDay) await db.query('UPDATE freeagent_connections SET full_books_check=$2 WHERE entity_id=$1',[entityId,today()]);
    const matched = await autoMatch(db, entityId);
    if (actor==='autopilot' && !books.books_note && insertedIds.length) {
      const { applyExpenseRules }=await import('./expenseRules.js');
      await applyExpenseRules(db,cfg,entityId,insertedIds,fetchImpl);
    }
    // Ignore refreshed rows, explained lines and matches made by this very sync.
    if (insertedIds.length && (await db.query(`SELECT 1 FROM recipes WHERE enabled AND NOT is_example
      AND trigger->>'kind'='event' AND trigger->>'event'='freeagent.unmatched' LIMIT 1`)).rows.length) {
      const {emitRecipeEvent} = await import('./recipes/engine.js');
      const lines = await db.query(`SELECT id, amount, dated_on FROM bank_transactions
        WHERE entity_id=$1 AND id=ANY($2) AND match_status='unmatched' AND unexplained_amount<>0 AND NOT fa_explained`,[entityId,insertedIds]);
      for (const line of lines.rows) {
        await emitRecipeEvent(db,'freeagent.unmatched',{
          recordId:line.id,entityId,amount:Math.abs(Number(line.amount)),
          direction:Number(line.amount)<0?'out':'in',date:line.dated_on,
        });
      }
    }
    const fetched = (await db.query('SELECT count(*)::int AS n FROM bank_transactions WHERE entity_id = $1 AND dated_on >= $2', [entityId, from])).rows[0].n;
    await audit(db, { actor, action: 'freeagent-sync', recordType: 'entity', recordId: entityId, after: { accounts: accounts.length, added, matched, ...books } });
    return { entity_id: entityId, from, accounts: accounts.length, added, fetched, matched, ...books };
  } catch (err) {
    await db.query('UPDATE freeagent_connections SET last_error = $2 WHERE entity_id = $1', [entityId, err.message]);
    throw err;
  }
}

/** What the agent should have paid into each entity's bank for each posted statement. */
export async function expectedPayments(db, { entityId } = {}) {
  const statements = (await db.query(
    "SELECT * FROM statements WHERE status = 'posted' ORDER BY coalesce(period_end, received_on)",
  )).rows;
  const out = [];
  for (const s of statements) {
    const lines = (await db.query('SELECT * FROM statement_lines WHERE statement_id = $1', [s.id])).rows;
    for (const part of await splitByEntity(db, s, lines)) {
      if (!part.entity_id || (entityId && part.entity_id !== entityId)) continue;
      out.push({ statement_id: s.id, entity_id: part.entity_id, entity_name: part.name, amount: part.amount, period_start: s.period_start, period_end: s.period_end, received_on: s.received_on });
    }
  }
  return out;
}

/**
 * Match unmatched money-in to expected statement payments: same entity, same amount (to the penny),
 * dated within the window around the statement. Only unambiguous matches are made automatically.
 */
export async function autoMatch(db, entityId) {
  const cfg = (await setting(db, 'reconciliation')) || {};
  const tol = Number(cfg.toleranceGbp ?? 0.01);
  const expected = await expectedPayments(db, { entityId });
  const taken = new Set((await db.query(
    "SELECT statement_id FROM bank_transactions WHERE entity_id = $1 AND statement_id IS NOT NULL", [entityId],
  )).rows.map((r) => r.statement_id));
  const open = (await db.query(
    "SELECT * FROM bank_transactions WHERE entity_id = $1 AND match_status = 'unmatched' AND amount > 0 ORDER BY dated_on", [entityId],
  )).rows;
  let matched = 0;
  for (const exp of expected) {
    if (taken.has(exp.statement_id)) continue;
    const anchor = exp.period_end || exp.received_on;
    const lo = addDays(anchor, -(cfg.daysBefore ?? 5));
    const hi = addDays(anchor, cfg.daysAfter ?? 21);
    const candidates = open.filter((t) => t.match_status === 'unmatched' && Math.abs(Number(t.amount) - exp.amount) <= tol && t.dated_on >= lo && t.dated_on <= hi);
    if (candidates.length !== 1) continue;
    const t = candidates[0];
    await db.query("UPDATE bank_transactions SET statement_id = $2, match_status = 'matched', matched_by = 'auto' WHERE id = $1", [t.id, exp.statement_id]);
    t.match_status = 'matched';
    taken.add(exp.statement_id);
    matched++;
  }
  return matched;
}

/** Each expected payment with the bank line that paid it, or how overdue it is. */
export async function reconciliation(db, { entityId } = {}) {
  const cfg = (await setting(db, 'reconciliation')) || {};
  const expected = await expectedPayments(db, { entityId });
  const tx = (await db.query("SELECT * FROM bank_transactions WHERE statement_id IS NOT NULL")).rows;
  const connected = new Set((await db.query('SELECT entity_id FROM freeagent_connections')).rows.map((r) => r.entity_id));
  return expected.map((e) => {
    const t = tx.find((x) => x.statement_id === e.statement_id && x.entity_id === e.entity_id);
    const anchor = e.period_end || e.received_on;
    const late = !t && connected.has(e.entity_id) && addDays(anchor, cfg.alertAfterDays ?? 14) < today();
    return { ...e, connected: connected.has(e.entity_id), transaction: t || null, status: t ? 'paid' : late ? 'missing' : 'waiting' };
  });
}
