import { runCompletion } from './hermesRun.js';
// AI calls (any OpenAI-compatible endpoint: Hermes, OpenAI, OpenRouter, a local model), with a
// token log and a monthly spending cap (setting `ai_budget`). Free models cost 0 and always run.
import { newId } from './ids.js';
import { setting } from './settings.js';
import { HttpError } from './errors.js';

const round4 = (n) => Math.round(n * 10000) / 10000;
const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
const hostOf = (url) => { try { return new URL(url).host; } catch { return null; } };

/** Price of a call from the price table: per million tokens, by model name, else "default". */
export function costOf(cfg, model, promptTokens, completionTokens) {
  const prices = cfg?.pricesPerMillionTokensGbp || {};
  const p = prices[model] || prices.default || { in: 0, out: 0 };
  return round4(((Number(p.in) || 0) * promptTokens + (Number(p.out) || 0) * completionTokens) / 1e6);
}

/** Spend this calendar month against the cap. */
export async function budgetStatus(db, { at = new Date() } = {}) {
  const cfg = (await setting(db, 'ai_budget')) || {};
  const from = monthStart(at);
  const rows = (await db.query(
    'SELECT job, model, count(*)::int AS calls, sum(prompt_tokens)::int AS prompt_tokens, sum(completion_tokens)::int AS completion_tokens, sum(cost_gbp) AS cost FROM ai_usage WHERE at >= $1 GROUP BY job, model ORDER BY job, model',
    [from],
  )).rows.map((r) => ({ ...r, cost: round4(Number(r.cost) || 0) }));
  const spent = round4(rows.reduce((s, r) => s + r.cost, 0));
  const cap = Number(cfg.monthlyCapGbp) || 0;
  return {
    month: from.slice(0, 7), cap, spent, remaining: cap ? round4(Math.max(0, cap - spent)) : null,
    usedPercent: cap ? Math.round((spent / cap) * 100) : null,
    warn: cap ? spent >= (cap * (Number(cfg.warnAtPercent) || 80)) / 100 : false,
    over: cap ? spent >= cap : false,
    tokens: rows.reduce((s, r) => s + r.prompt_tokens + r.completion_tokens, 0),
    byJob: rows,
  };
}

/** May a job that would cost about `estimateGbp` run now? Free work always may. */
export async function allowance(db, { estimateGbp = 0 } = {}) {
  const b = await budgetStatus(db);
  const est = Number(estimateGbp) || 0;
  const allowed = est <= 0 || !b.cap || b.spent + est <= b.cap;
  return { allowed, ...b, estimateGbp: est, reason: allowed ? null : `Monthly AI cap of £${b.cap} would be passed (spent £${b.spent})` };
}

export async function logUsage(db, { job, provider = null, model = null, promptTokens = 0, completionTokens = 0, costGbp = null, actor = null, ok = true, note = null }) {
  const cfg = (await setting(db, 'ai_budget')) || {};
  const p = Math.max(0, Math.round(Number(promptTokens) || 0));
  const c = Math.max(0, Math.round(Number(completionTokens) || 0));
  const cost = costGbp !== null && costGbp !== undefined && Number.isFinite(Number(costGbp)) ? Math.max(0, Number(costGbp)) : costOf(cfg, model, p, c);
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
    const cfg = (await setting(db, 'ai_budget')) || {};
    const paid = costOf(cfg, model, 1e6, 1e6) > 0;
    if (paid) {
      const b = await budgetStatus(db);
      if (b.over) throw new HttpError(429, `Monthly AI cap of £${b.cap} reached (spent £${b.spent}). Raise it in Settings > Assistant or use a free model.`);
    }
  }
}

/**
 * One chat call that must answer in JSON. With `db`, refuses when the month's cap is spent and the
 * model is not free, and logs the tokens used.
 */
export async function chatJson({ runSupport, ai, system, user, fetchImpl = fetch, db = null, job = 'other', actor = 'app', maxTokens = null, signal, idempotencyKey }) {
  if (!ai?.url || !ai?.model) throw new Error('No AI model set up');
  await checkBudget(db, ai.model);
  let res;
  try {
    res = runSupport ? await runCompletion({ai,system,user,fetchImpl,signal,idempotencyKey,support:runSupport}) : await fetchImpl(`${ai.url.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(ai.key ? { authorization: `Bearer ${ai.key}` } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      ...(signal ? { signal } : {}),
      body: JSON.stringify({
        model: ai.model, ...(ai.provider ? { provider:ai.provider } : {}), temperature: 0, ...(idempotencyKey ? { stream: false } : {}), response_format: { type: 'json_object' },
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
    });
  } catch (err) {
    if (db) await logUsage(db, { job, provider: hostOf(ai.url), model: ai.model, actor, ok: false, note: err.message });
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
    await logUsage(db, {
      job, provider: hostOf(ai.url), model: data?.runtime?.model || ai.model, actor, ok: !error,
      promptTokens: data?.usage?.prompt_tokens, completionTokens: data?.usage?.completion_tokens,
      note: error?.message || null,
    });
  }
  if (error) throw error;
  return result;
}
