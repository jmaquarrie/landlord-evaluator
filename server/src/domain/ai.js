import { runCompletion } from './hermesRun.js';
// AI calls (any OpenAI-compatible endpoint: Hermes, OpenAI, OpenRouter, a local model), with a
// token log and a monthly spending cap (setting `ai_budget`). Free models cost 0 and always run.
import { newId } from './ids.js';
import { setting } from './settings.js';
import { HttpError } from './errors.js';

const round4 = (n) => Math.round(n * 10000) / 10000;
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
const hostOf = (url) => { try { return new URL(url).host; } catch { return null; } };

export const DEFAULT_MODEL_COSTS = {
  'gpt-4o': { in: 2.5, out: 10, currency: 'USD' },
  'gpt-4o-mini': { in: 0.15, out: 0.6, currency: 'USD' },
  'gpt-4.1': { in: 2, out: 8, currency: 'USD' },
  'gpt-4.1-mini': { in: 0.4, out: 1.6, currency: 'USD' },
  'o1': { in: 15, out: 60, currency: 'USD' },
  'o3-mini': { in: 1.1, out: 4.4, currency: 'USD' },
  'o4-mini': { in: 1.1, out: 4.4, currency: 'USD' },
  'claude-3.5-sonnet': { in: 3, out: 15, currency: 'USD' },
  'claude-3-5-sonnet': { in: 3, out: 15, currency: 'USD' },
  'claude-3.7-sonnet': { in: 3, out: 15, currency: 'USD' },
  'claude-sonnet-4': { in: 3, out: 15, currency: 'USD' },
  'claude-3.5-haiku': { in: 0.8, out: 4, currency: 'USD' },
  'gemini-2.5-flash': { in: 0.15, out: 0.6, currency: 'USD' },
  'gemini-2.5-pro': { in: 1.25, out: 10, currency: 'USD' },
  'gemini-2.0-flash': { in: 0.1, out: 0.4, currency: 'USD' },
  'deepseek-chat': { in: 0.27, out: 1.1, currency: 'USD' },
  'deepseek-reasoner': { in: 0.55, out: 2.19, currency: 'USD' },
};

const USD_TO_GBP = 0.79;

function lookupModelPrice(table, model) {
  if (!table || typeof table !== 'object' || !model) return null;
  if (table[model]) return table[model];
  const short = model.includes('/') ? model.slice(model.indexOf('/') + 1) : null;
  if (short && table[short]) return table[short];
  return null;
}

/** Price of a call from settings.model_costs (preferred) or ai_budget.pricesPerMillionTokensGbp, else "default". */
export function costOf(cfg, model, promptTokens, completionTokens, modelCosts = null) {
  const mc = lookupModelPrice(modelCosts, model)
    || (!lookupModelPrice(cfg?.pricesPerMillionTokensGbp, model) && lookupModelPrice(DEFAULT_MODEL_COSTS, model));
  if (mc && typeof mc === 'object') {
    const inRate = Number(mc.in ?? mc.input) || 0;
    const outRate = Number(mc.out ?? mc.output) || 0;
    const factor = mc.currency === 'USD' ? (Number(mc.usdToGbp) || USD_TO_GBP) : 1;
    return round4(((inRate * promptTokens + outRate * completionTokens) / 1e6) * factor);
  }
  const prices = cfg?.pricesPerMillionTokensGbp || {};
  const p = lookupModelPrice(prices, model) || prices.default || { in: 0, out: 0 };
  return round4(((Number(p.in) || 0) * promptTokens + (Number(p.out) || 0) * completionTokens) / 1e6);
}

/** Spend this calendar month against the cap. */
export async function budgetStatus(db, { at = new Date() } = {}) {
  const cfg = (await setting(db, 'ai_budget')) || {};
  const from = monthStart(at);
  const prices = await setting(db, 'model_costs');
  const rows = (await db.query(
    'SELECT job, model, count(*)::int AS calls, sum(prompt_tokens)::int AS prompt_tokens, sum(completion_tokens)::int AS completion_tokens, sum(cost_gbp) AS cost FROM ai_usage WHERE at >= $1 GROUP BY job, model ORDER BY job, model',
    [from],
  )).rows.map((r) => ({ ...r, cost: round4(Number(r.cost) || 0) }));
  const models = (await db.query(
    'SELECT DISTINCT model FROM ai_usage WHERE model IS NOT NULL ORDER BY model',
  )).rows.map((r) => r.model);
  const spent = round4(rows.reduce((s, r) => s + r.cost, 0));
  const cap = Number(cfg.monthlyCapGbp) || 0;
  const reserved = Number((await db.query('SELECT sum(amount) AS total FROM ai_reservations WHERE expires_at>now()')).rows[0].total || 0);
  return {
    month: from.slice(0, 7), cap, spent, reserved, remaining: cap ? round4(Math.max(0, cap - spent - reserved)) : null,
    usedPercent: cap ? Math.round((spent / cap) * 100) : null,
    warn: cap ? spent >= (cap * (Number(cfg.warnAtPercent) || 80)) / 100 : false,
    over: cap ? spent >= cap : false,
    tokens: rows.reduce((s, r) => s + r.prompt_tokens + r.completion_tokens, 0),
    unpriced: models.filter((m) => !lookupModelPrice(cfg.pricesPerMillionTokensGbp, m)
      && !lookupModelPrice(prices, m) && !lookupModelPrice(DEFAULT_MODEL_COSTS, m)),
    byJob: rows,
    models,
    defaultModelCosts: DEFAULT_MODEL_COSTS,
  };
}

/** May a job that would cost about `estimateGbp` run now? Free work always may. */
export async function allowance(db, { estimateGbp = 0 } = {}) {
  const b = await budgetStatus(db);
  const est = Number(estimateGbp) || 0;
  const allowed = est <= 0 || !b.cap || est <= b.remaining;
  return { allowed, ...b, estimateGbp: est, reason: allowed ? null : `Monthly AI cap of £${b.cap} would be passed (spent £${b.spent})` };
}

export async function logUsage(db, { job, provider = null, model = null, promptTokens = 0, completionTokens = 0, costGbp = null, actor = null, ok = true, note = null }) {
  const [cfg, modelCosts] = await Promise.all([setting(db, 'ai_budget'), setting(db, 'model_costs')]);
  const p = Math.max(0, Math.round(Number(promptTokens) || 0));
  const c = Math.max(0, Math.round(Number(completionTokens) || 0));
  const cost = costGbp !== null && costGbp !== undefined && Number.isFinite(Number(costGbp)) ? Math.max(0, Number(costGbp)) : costOf(cfg || {}, model, p, c, modelCosts || {});
  const { rows } = await db.query(
    `INSERT INTO ai_usage (id, job, provider, model, prompt_tokens, completion_tokens, cost_gbp, actor, ok, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [newId(), String(job).slice(0, 80), provider && String(provider).slice(0, 120), model && String(model).slice(0, 120), p, c, cost, actor && String(actor).slice(0, 80), !!ok, note && String(note).slice(0, 500)],
  );
  return { ...rows[0], cost_gbp: Number(rows[0].cost_gbp) };
}

// Apply the same cap to JSON calls and the existing streaming Hermes client.
export async function checkBudget(db, model) {
  if (db) {
    const [cfg, modelCosts] = await Promise.all([setting(db, 'ai_budget'), setting(db, 'model_costs')]);
    const paid = costOf(cfg || {}, model, 1e6, 1e6, modelCosts || {}) > 0;
    if (paid) {
      const b = await budgetStatus(db);
      if (b.over || b.remaining === 0) throw new HttpError(429, `Monthly AI cap of £${b.cap} reached (spent £${b.spent}). Raise it in Settings > Assistant or use a free model.`);
    }
  }
}

// Hold estimates only while a paid job is in flight. No database lock spans a provider call.
async function reserve(db, model, input, maxTokens) {
  if (!db) return null;
  const [cfg, rates] = await Promise.all([setting(db, 'ai_budget'), setting(db, 'model_costs')]);
  if (!(Number(cfg?.monthlyCapGbp) > 0) || costOf(cfg, model, 1e6, 1e6, rates) <= 0) return null;
  const limit = Number(maxTokens) > 0 ? Number(maxTokens) : Number(cfg.maxOutputTokens) || 4096;
  const amount = Math.max(0.0001, costOf(cfg, model, Buffer.byteLength(input()) + 256, limit, rates));
  const id = newId();
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext('nectar-ai-reservation'))");
    await tx.query('DELETE FROM ai_reservations WHERE expires_at<=now()');
    const usage = (await tx.query(`SELECT
      coalesce((SELECT sum(cost_gbp) FROM ai_usage WHERE at >= $1),0) +
      coalesce((SELECT sum(amount) FROM ai_reservations),0) AS total`, [monthStart()])).rows[0];
    if (round4(Number(usage.total) + amount) > Number(cfg.monthlyCapGbp)) {
      throw new HttpError(429, 'Monthly AI cap would be exceeded including pending jobs. Check Settings > Assistant.');
    }
    await tx.query("INSERT INTO ai_reservations VALUES ($1,$2,now()+interval '30 minutes')", [id, amount]);
    return { id, amount, limit };
  });
}

/**
 * One chat call that must answer in JSON. With `db`, refuses when the month's cap is spent and the
 * model is not free, and logs the tokens used. `images` ([{ mime, data: base64 }]) go with the question.
 */
export async function chatJson({ runSupport, ai, system, user, images = null, fetchImpl = fetch, db = null, job = 'other', actor = 'app', maxTokens = null, signal, idempotencyKey }) {
  if (!ai?.url || !ai?.model) throw new Error('No AI model set up');
  const fullSystem = ai.context && String(ai.context).trim()
    ? `${String(ai.context).trim()}\n\n${system}`
    : system;
  const hold = await reserve(db, ai.model, () => JSON.stringify([fullSystem, user, images]), maxTokens);
  if (hold) maxTokens = hold.limit;
  const settle = async (usage) => {
    if (!hold) return logUsage(db, usage);
    await db.transaction(async (tx) => {
      await logUsage(tx, usage);
      await tx.query('DELETE FROM ai_reservations WHERE id=$1', [hold.id]);
    });
  };
  let res;
  try {
    res = runSupport ? await runCompletion({ai,system:fullSystem,user,fetchImpl,signal,idempotencyKey,support:runSupport}) : await fetchImpl(`${ai.url.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(ai.key ? { authorization: `Bearer ${ai.key}` } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      ...(signal ? { signal } : {}),
      body: JSON.stringify({
        model: ai.model, ...(ai.provider ? { provider:ai.provider } : {}), temperature: 0, ...(idempotencyKey ? { stream: false } : {}), response_format: { type: 'json_object' },
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
        messages: [{ role: 'system', content: fullSystem }, { role: 'user',
          content: images?.length ? [{ type: 'text', text: user }, ...images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } }))] : user }],
      }),
    });
  } catch (err) {
    if (db) await settle({ job, provider: hostOf(ai.url), model: ai.model, actor, ok: false, note: err.message });
    throw err;
  }
  let result, data, error;
  if (res.ok) {
    try {
      data = await res.json();
      const choice = data?.choices?.[0];
      if (['cancelled','error','length'].includes(choice?.finish_reason)) throw new Error('Incomplete answer');
      const content = choice?.message?.content;
      result = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      error = signal?.aborted ? signal.reason : new HttpError(502, 'The AI returned an unreadable answer. Check the source or try again.');
    }
  } else error = new HttpError(502, 'The AI provider returned HTTP ' + res.status + '. Check the model settings.');
  if (db) {
    const estimated = hold && res.ok && (data?.usage?.prompt_tokens == null || data?.usage?.completion_tokens == null);
    await settle({
      ...(estimated ? { costGbp: hold.amount } : {}),
      job, provider: hostOf(ai.url), model: data?.runtime?.model || ai.model, actor, ok: !error,
      promptTokens: data?.usage?.prompt_tokens, completionTokens: data?.usage?.completion_tokens,
      note: error?.message || (estimated ? 'Estimated cost. Provider omitted usage.' : null),
    });
  }
  if (error) throw error;
  return result;
}
