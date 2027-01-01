import { round2 } from '../../../src/lib/finance/payments.js';
// FreeAgent categories and explanations. Each owning entity has its own FreeAgent account (a Ltd
// company's books are separate from a personal joint holding's), so categories and the mapping
// from this app's money categories are kept per entity.
//
// Explaining a bank line writes to the books, so it always goes through the approval queue:
// proposeExplanation() puts it there, and the approved item is carried out by explainApproved().
// FreeAgent docs: https://dev.freeagent.com/docs/categories, /docs/bank_transaction_explanations
import { badRequest, conflict, notFound } from './errors.js';
import { audit } from './audit.js';
import { clientFor } from './freeagent.js';
import { createApproval } from './approvals.js';
import { setting } from './settings.js';

const KINDS = ['admin_expenses_categories', 'cost_of_sales_categories', 'income_categories', 'general_categories'];
const KIND_LABEL = { admin_expenses_categories: 'expense', cost_of_sales_categories: 'cost of sales', income_categories: 'income', general_categories: 'general' };

/** Read an entity's chart of accounts from FreeAgent and keep it. */
export async function syncCategories(db, cfg, entityId, { fetchImpl = fetch } = {}) {
  const client = await clientFor(db, cfg, entityId, { fetchImpl });
  const body = await client.get('/v2/categories');
  // Refresh atomically. A failed or empty response must not erase the last usable chart.
  const rows = new Map();
  for (const kind of new Set([...KINDS,...Object.keys(body).filter(k=>k.endsWith('_categories') && Array.isArray(body[k]))])) {
    for (const c of body[kind] || []) {
      if (c?.url && c.description) rows.set(c.url, { ...c, kind: KIND_LABEL[kind] || 'general' });
    }
  }
  if (!rows.size) throw badRequest('FreeAgent returned no categories. Kept the previous list.');
  const count = rows.size;
  await db.transaction(async tx => {
    await tx.query('DELETE FROM freeagent_categories WHERE entity_id = $1', [entityId]);
    await tx.query(`INSERT INTO freeagent_categories (entity_id,url,nominal_code,description,kind,allowable_for_tax)
      SELECT $1,url,nominal_code,description,kind,allowable_for_tax FROM jsonb_to_recordset($2::jsonb)
      AS c(url text,nominal_code text,description text,kind text,allowable_for_tax boolean)`,
      [entityId,JSON.stringify([...rows.values()])]);
  });
  return { entity_id: entityId, categories: count };
}

const words = (s) => new Set(String(s || '').toLowerCase().replace(/[^a-z ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !['and', 'the', 'for', 'other'].includes(w)));

/** Best-guess FreeAgent category for one app category (shared words; income only for income). */
export function suggestCategory(appCategory, categories, { income = false } = {}) {
  const want = words(appCategory);
  if (/rent$/i.test(appCategory) || /^rent/i.test(appCategory)) want.add('rental').add('rent').add('income');
  if (/repair/i.test(appCategory)) want.add('repairs').add('maintenance').add('renewals');
  if (/agent/i.test(appCategory)) want.add('letting').add('agent').add('management').add('fees');
  let best = null;
  for (const c of categories) {
    if (income !== (c.kind === 'income')) continue;
    const have = words(c.description);
    let score = 0;
    for (const w of want) if (have.has(w) || [...have].some((h) => h.startsWith(w.slice(0, 5)))) score++;
    if (score > (best?.score || 0)) best = { ...c, score };
  }
  return best ? { nominal_code: best.nominal_code, url: best.url, description: best.description } : null;
}

/** Categories for each connected entity, the saved mapping and suggestions for the gaps. */
export async function categoryMapping(db, { entityId = null } = {}) {
  const cfg = (await setting(db, 'freeagent_categories')) || {};
  const map = cfg.map || {};
  const appCats = ((await db.query("SELECT items FROM lists WHERE key = 'cost_categories'")).rows[0]?.items) || [];
  const entities = (await db.query(
    `SELECT e.id, e.name, e.kind FROM entities e JOIN freeagent_connections f ON f.entity_id = e.id ${entityId ? 'WHERE e.id = $1' : ''} ORDER BY e.name`,
    entityId ? [entityId] : [],
  )).rows;
  const out = [];
  for (const e of entities) {
    const cats = (await db.query('SELECT * FROM freeagent_categories WHERE entity_id = $1 ORDER BY kind, nominal_code, description', [e.id])).rows;
    const saved = map[e.id] || {};
    out.push({
      ...e,
      categories: cats,
      rows: [...new Set([...appCats, 'Rent'])].map((name) => {
        const code = saved[name];
        const chosen = code ? cats.find((c) => c.nominal_code === code || c.url === code) : null;
        return {
          appCategory: name,
          chosen: chosen ? { nominal_code: chosen.nominal_code, url: chosen.url, description: chosen.description } : null,
          suggestion: chosen ? null : suggestCategory(name, cats, { income: /^rent\b/i.test(name) }),
        };
      }),
    });
  }
  return out;
}

/** Map one app category to a FreeAgent category (by nominal code) for one entity. */
export async function saveMapping(db, entityId, appCategory, nominalCode, { actor = 'owner' } = {}) {
  const cfg = (await setting(db, 'freeagent_categories')) || { map: {} };
  const map = { ...(cfg.map || {}) };
  map[entityId] = { ...(map[entityId] || {}) };
  if (nominalCode) map[entityId][appCategory] = String(nominalCode);
  else delete map[entityId][appCategory];
  const value = { ...cfg, map };
  await db.query(
    `INSERT INTO settings (key, effective_from, value) VALUES ('freeagent_categories', '1900-01-01', $1)
     ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(value)],
  );
  await audit(db, { actor, action: 'update', recordType: 'settings', recordId: 'freeagent_categories', after: { entityId, appCategory, nominalCode } });
  return value;
}

async function categoryUrl(db, entityId, appCategory, map) {
  const code = map?.[entityId]?.[appCategory];
  if (!code) return null;
  const row = (await db.query('SELECT url FROM freeagent_categories WHERE entity_id = $1 AND (nominal_code = $2 OR url = $2)', [entityId, code])).rows[0];
  return row?.url || null;
}

/**
 * The explanations a bank line needs. A line matched to an agent statement is split by category
 * (rent in, fees and repairs out) from the statement's posted lines for that entity; any other line
 * takes one category given by the owner.
 */
export async function draftExplanation(db, bankTransactionId, { category = null, description = null, categoryUrl: chosen = null } = {}) {
  const t = (await db.query('SELECT * FROM bank_transactions WHERE id = $1', [bankTransactionId])).rows[0];
  if (!t) throw notFound('Bank line not found');
  if (!t.external_url) throw badRequest('This bank line did not come from FreeAgent');
  if (t.fa_explained || t.explanation_status === 'explained') throw conflict('Already explained in FreeAgent');
  const cfg = (await setting(db, 'freeagent_categories')) || {};
  const parts = [];
  const missing = [];
  if (chosen) {
    // Picked from this company's own FreeAgent categories, so no mapping is needed.
    const cat = (await db.query('SELECT url, description FROM freeagent_categories WHERE entity_id = $1 AND url = $2', [t.entity_id, chosen])).rows[0];
    if (!cat) throw badRequest("Pick one of this company's FreeAgent categories");
    parts.push({ appCategory: cat.description, category: cat.url, gross_value: Number(t.amount), description: description || t.description || cat.description });
  } else if (t.statement_id && !category) {
    const lines = (await db.query(
      `SELECT l.category, l.amount, l.date FROM ledger_lines l
        WHERE l.source = 'agent-statement' AND l.external_ref LIKE $1 AND l.entity_id = $2`,
      [`statement:${t.statement_id}:%`, t.entity_id],
    )).rows;
    const byCat = new Map();
    for (const l of lines) byCat.set(l.category, round2((byCat.get(l.category) || 0) + Number(l.amount)));
    const total = round2([...byCat.values()].reduce((s, v) => s + v, 0));
    if (Math.abs(total - Number(t.amount)) > 0.01) {
      throw badRequest(`The statement lines for this entity add up to £${total.toFixed(2)} but the bank line is £${Number(t.amount).toFixed(2)}. Explain it in FreeAgent by hand, or fix the statement.`);
    }
    for (const [cat, amount] of byCat) {
      if (!amount) continue;
      const url = await categoryUrl(db, t.entity_id, cat, cfg.map);
      if (!url) missing.push(cat);
      parts.push({ appCategory: cat, category: url, gross_value: amount, description: `${cat} (letting agent statement)` });
    }
  } else {
    if (!category) throw badRequest('Pick a category for this bank line');
    const url = await categoryUrl(db, t.entity_id, category, cfg.map);
    if (!url) missing.push(category);
    parts.push({ appCategory: category, category: url, gross_value: Number(t.amount), description: description || t.description || category });
  }
  if (missing.length) throw badRequest(`Map these to FreeAgent categories first (Settings > FreeAgent): ${[...new Set(missing)].join(', ')}`);
  return {
    bankTransaction: t,
    explanations: parts.map((p) => ({ ...p, bank_transaction: t.external_url, dated_on: t.dated_on })),
  };
}

/** Put the explanation in the approval queue (carried out by the app once approved). */
export async function proposeExplanation(db, bankTransactionId, opts = {}, { actor = 'owner', notify = null } = {}) {
  const { bankTransaction: t, explanations } = await draftExplanation(db, bankTransactionId, opts);
  const waiting = (await db.query("SELECT id FROM approvals WHERE dedupe_key = $1 AND status IN ('pending', 'approved')", [`freeagent_explain:${t.id}`])).rows[0];
  if (waiting) throw conflict('This bank line is already waiting for approval');
  const summary = explanations.map((e) => `${e.appCategory}: £${e.gross_value.toFixed(2)}`).join('; ');
  const a = await createApproval(db, {
    kind: 'freeagent',
    title: `Explain £${Number(t.amount).toFixed(2)} on ${t.dated_on} in FreeAgent`,
    summary,
    payload: { action: 'explain', bankTransactionId: t.id, entityId: t.entity_id, explanations },
    record_type: 'entity',
    record_id: t.entity_id,
    entity_id: t.entity_id,
    executor: 'app',
    dedupe_key: `freeagent_explain:${t.id}`,
  }, { actor, notify });
  await db.query("UPDATE bank_transactions SET explanation_status = 'proposed' WHERE id = $1 AND explanation_status <> 'explained'", [t.id]);
  return a;
}

/** Carry out an approved explanation: one POST per part. */
export async function explainApproved(db, cfg, approval, { fetchImpl = fetch } = {}) {
  if (approval.status !== 'approved') throw conflict('Only approved items are carried out');
  const { bankTransactionId, entityId, explanations } = approval.payload || {};
  const t = (await db.query('SELECT * FROM bank_transactions WHERE id = $1', [bankTransactionId])).rows[0];
  if (!t || t.entity_id !== entityId) throw badRequest('The bank line has gone or changed entity');
  if (t.fa_explained || t.explanation_status === 'explained') return { ok: true, result: { skipped: 'already explained' } };
  const client = await clientFor(db, cfg, entityId, { fetchImpl });
  const done = [];
  async function alreadyDone() {
    if (!t.external_url) return false;
    const live = (await client.get(t.external_url)).bank_transaction;
    if (live?.unexplained_amount == null || live.unexplained_amount === '' || Number(live.unexplained_amount) !== 0) return false;
    await db.query("UPDATE bank_transactions SET explanation_status='explained', fa_explained=true, unexplained_amount=0 WHERE id=$1",[t.id]);
    return true;
  }
  try {
    if (await alreadyDone()) return {ok:true,result:{skipped:'already explained'}};
    for (const e of explanations) {
      const r = await client.post('/v2/bank_transaction_explanations', {
        bank_transaction_explanation: {
          bank_transaction: e.bank_transaction, dated_on: e.dated_on, description: String(e.description || '').slice(0, 250),
          gross_value: String(round2(e.gross_value).toFixed(2)), category: e.category,
        },
      });
      done.push(r.location || r.body?.bank_transaction_explanation?.url || null);
    }
    await db.query("UPDATE bank_transactions SET unexplained_amount=0, fa_explained=true, explanation_status = 'explained', explanation_result = $2 WHERE id = $1", [t.id, JSON.stringify({ explanations: done })]);
    return { ok: true, result: { explanations: done } };
  } catch (err) {
    if (/already been fully explained/i.test(err.message) && await alreadyDone().catch(()=>false)) return {ok:true,result:{skipped:'already explained'}};
    await db.query("UPDATE bank_transactions SET explanation_status = 'failed', explanation_result = $2 WHERE id = $1", [t.id, JSON.stringify({ error: err.message, done })]);
    return { ok: false, result: { error: err.message, done } };
  }
}

/**
 * After a sync: put every matched agent payment that isn't explained yet into the approval queue,
 * when Settings > FreeAgent says so and its categories are mapped. Lines that can't be drafted
 * (a category not mapped, totals that disagree) are left for you and counted.
 */
export async function proposeMatched(db, entityId, { actor = 'automation', notify = null } = {}) {
  const cfg = (await setting(db, 'freeagent_categories')) || {};
  if (cfg.explainAfterPosting === false || !cfg.map?.[entityId]) return { proposed: 0, skipped: 0 };
  const rows = (await db.query(
    "SELECT id FROM bank_transactions WHERE entity_id = $1 AND NOT fa_explained AND match_status = 'matched' AND statement_id IS NOT NULL AND explanation_status = 'none'",
    [entityId],
  )).rows;
  let proposed = 0;
  let skipped = 0;
  for (const r of rows) {
    try { await proposeExplanation(db, r.id, {}, { actor, notify }); proposed++; } catch { skipped++; }
  }
  return { proposed, skipped };
}

/** A rejected explanation frees the bank line to be proposed again. */
export async function afterRejected(db, approval) {
  if (approval.kind !== 'freeagent' || approval.payload?.action !== 'explain') return;
  await db.query("UPDATE bank_transactions SET explanation_status = 'none' WHERE id = $1 AND explanation_status = 'proposed'", [approval.payload.bankTransactionId]);
}
