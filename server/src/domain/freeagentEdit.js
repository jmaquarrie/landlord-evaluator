import { round2 } from '../../../src/lib/finance/payments.js';
// Changing how a bank line is explained, straight in FreeAgent (F-385, F-386). The owner's own click
// is the approval (DECISIONS #56), so the automation token can't come this way: it still proposes
// through freeagentBooks.js. FreeAgent stays the source of truth: every save goes there first, then
// that day's books are read back.
// API: https://dev.freeagent.com/docs/bank_transaction_explanations
import { audit } from './audit.js';
import { badRequest, notFound } from './errors.js';
import { clientFor } from './freeagent.js';
import { syncCategories } from './freeagentBooks.js';
import { freeagentTargets, mirrorExplanations } from './freeagentMirror.js';

async function lineOf(db, id) {
  const t = (await db.query(
    `SELECT t.*, a.name AS account_name, c.subdomain, c.company_type
       FROM bank_transactions t JOIN bank_accounts a ON a.id = t.bank_account_id
       LEFT JOIN freeagent_connections c ON c.entity_id = t.entity_id WHERE t.id = $1`, [id],
  )).rows[0];
  if (!t) throw notFound('Bank line not found');
  if (!t.external_url) throw badRequest('This bank line did not come from FreeAgent');
  return t;
}

/** Why an explanation can't be changed from here, or null when it can. */
function fixedBecause(x) {
  if (x.is_locked) return x.locked_reason ? `FreeAgent has locked this: ${x.locked_reason}` : 'FreeAgent has locked this entry.';
  if (x.transfer_bank_account) return 'This is a transfer between your accounts. Change it in FreeAgent.';
  if (x.paid_invoice || x.paid_bill) return `This pays ${x.paid_invoice ? 'an invoice' : 'a bill'}. Change it in FreeAgent.`;
  if (x.paid_user) return 'This was paid to or from a person in the company. Change it in FreeAgent.';
  return null;
}

const tidy = (x) => ({
  url: x.url, category: x.category || null, description: x.description || '', gross_value: Number(x.gross_value),
  target: x.property || x.project || null, receipt_reference: x.receipt_reference || '',
  sales_tax_rate: x.sales_tax_rate == null || x.sales_tax_rate === '' ? null : Number(x.sales_tax_rate),
  marked_for_review: Boolean(x.marked_for_review), attachments: (x.attachments || []).length, fixed: fixedBecause(x),
});

async function readLive(client, t) {
  const tx = (await client.get(t.external_url)).bank_transaction || {};
  // Most accounts send the explanations in full with the line; read any that come as an address only.
  const parts = [];
  for (const x of tx.bank_transaction_explanations || []) {
    parts.push(typeof x === 'string' ? (await client.get(x)).bank_transaction_explanation : x);
  }
  return { tx, parts: parts.filter((x) => x?.url) };
}

const categoriesOf = async (db, entityId) => (await db.query(
  'SELECT url, nominal_code, description, kind FROM freeagent_categories WHERE entity_id = $1 ORDER BY kind, description', [entityId],
)).rows;

/** Everything the bank line window shows, read from FreeAgent now. */
export async function openBankLine(db, cfg, id, { fetchImpl = fetch } = {}) {
  const t = await lineOf(db, id);
  const client = await clientFor(db, cfg, t.entity_id, { fetchImpl });
  const { tx, parts } = await readLive(client, t);
  // Refresh for each editor. Keep the last complete chart during a temporary outage.
  try { await syncCategories(db, cfg, t.entity_id, { fetchImpl }); }
  catch (error) { if (!(await categoriesOf(db,t.entity_id)).length) throw error; }
  const categories = await categoriesOf(db, t.entity_id);
  const previous = !parts.length && t.description?.trim().length>=4 ? (await db.query(
    `SELECT category FROM bank_transactions WHERE bank_account_id=$1 AND description=$2 AND sign(amount)=sign($3::numeric)
       AND dated_on<$4 AND fa_explained AND unexplained_amount=0 ORDER BY dated_on DESC,id LIMIT 5`,
    [t.bank_account_id,t.description,t.amount,t.dated_on])).rows : [];
  const matches = previous.length>=2 && previous.every(p=>p.category===previous[0].category)
    ? categories.filter(c=>c.description===previous[0].category) : [];
  const { targets } = await freeagentTargets(db, client, t.entity_id).catch(() => ({ targets: [] }));
  const { company = {} } = await client.get('/v2/company').catch(() => ({}));
  return {
    id: t.id, entity_id: t.entity_id, dated_on: t.dated_on, amount: Number(t.amount), description: tx.full_description || t.description,
    account_name: t.account_name, subdomain: t.subdomain, statement_id: t.statement_id,
    unexplained_amount: tx.unexplained_amount == null ? Number(t.unexplained_amount || 0) : Number(tx.unexplained_amount),
    repeatable: company.sales_tax_registration_status==='Not Registered' && Number(t.amount)<0 && !parts.length && !t.statement_id && t.description?.trim().length>=4 && Number(tx.unexplained_amount)===Number(t.amount),
    vat: company.sales_tax_registration_status === 'Registered',
    suggestion: matches.length===1 ? matches[0] : null,
    explanations: parts.map(tidy), categories, targets,
  };
}

/**
 * Save one part of a bank line in FreeAgent. `explanation` is the address of the part to change; without
 * it, the line's only part is changed, or a new one is made for what is still unexplained.
 */
export async function saveBankLine(db, cfg, id, body, { fetchImpl = fetch, actor = 'owner', ruleId = null } = {}) {
  const t = await lineOf(db, id);
  const client = await clientFor(db, cfg, t.entity_id, { fetchImpl });
  const { tx, parts } = await readLive(client, t);
  if (ruleId || body.repeat===true) {
    const { validateExpense }=await import('./expenseRules.js');
    await validateExpense(db,client,t,tx,parts,body,ruleId);
  }
  let part = null;
  if (body.explanation) {
    part = parts.find((x) => x.url === body.explanation);
    if (!part) throw badRequest('That part of the line has changed in FreeAgent. Open it again.');
  } else if (!body.add && parts.length) {
    if (parts.length > 1) throw badRequest('This line is split between categories. Open it to change each part.');
    [part] = parts;
  }
  const fixed = part && fixedBecause(part);
  if (fixed) throw badRequest(fixed);

  const out = {};
  if (body.category !== undefined || !part) {
    const known = (await db.query('SELECT url FROM freeagent_categories WHERE entity_id = $1 AND url = $2', [t.entity_id, String(body.category || '')])).rows[0];
    if (!known) throw badRequest("Pick one of this company's FreeAgent categories");
    out.category = known.url;
  }
  if (body.description !== undefined) out.description = String(body.description || '').trim().slice(0, 250);
  if (body.receipt_reference !== undefined) out.receipt_reference = String(body.receipt_reference || '').trim().slice(0, 100);
  if (body.sales_tax_rate !== undefined && body.sales_tax_rate !== null && body.sales_tax_rate !== '') {
    const rate = Number(body.sales_tax_rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw badRequest('The VAT rate must be a number from 0 to 100');
    out.sales_tax_rate = String(rate);
  }
  if (body.gross_value !== undefined && body.gross_value !== null) {
    const value = round2(Number(body.gross_value));
    if (!Number.isFinite(value) || !value || Math.sign(value) !== Math.sign(Number(t.amount)) || Math.abs(value) > Math.abs(Number(t.amount)) + 0.005) {
      throw badRequest(`The amount must be part of this line's £${Math.abs(Number(t.amount)).toFixed(2)}`);
    }
    out.gross_value = value.toFixed(2);
  }
  if (body.target !== undefined) {
    const { targets } = await freeagentTargets(db, client, t.entity_id);
    const chosen = body.target ? targets.find((x) => x.url === body.target) : null;
    if (body.target && !chosen) throw badRequest('That property is not in this FreeAgent account');
    out[chosen?.kind || (part?.property || /landlord/i.test(t.company_type || '') ? 'property' : 'project')] = chosen?.url || null;
  }

  if (part) {
    if (!Object.keys(out).length) throw badRequest('Nothing to change');
    await client.put(part.url, { bank_transaction_explanation: out });
  } else {
    const left = tx.unexplained_amount == null ? Number(t.amount) : Number(tx.unexplained_amount);
    if (!left) throw badRequest('This line is already fully explained');
    await client.post('/v2/bank_transaction_explanations', {
      bank_transaction_explanation: {
        bank_transaction: t.external_url, dated_on: t.dated_on, gross_value: round2(left).toFixed(2), description: String(t.description || '').slice(0, 250), ...out,
      },
    });
  }
  await audit(db, { actor, action: 'freeagent-explain', recordType: 'bank_transaction', recordId: t.id,
    before: part ? Object.fromEntries(Object.keys(out).map((k) => [k, part[k] ?? null])) : null, after: out });
  // The owner has just answered it, so a suggestion still waiting for this line is no longer needed.
  if (!ruleId) await db.query(
    `UPDATE approvals SET status = 'withdrawn', decision_note = 'Explained by hand', decided_by = $2, decided_at = now(), updated_at = now()
      WHERE dedupe_key = $1 AND status = 'pending'`, [`freeagent_explain:${t.id}`, actor],
  );

  // FreeAgent has it. If reading it back fails, say so rather than report the save as failed.
  try {
    const now = await readLive(client, t);
    if (body.repeat===true && now.tx.unexplained_amount!=null && Number(now.tx.unexplained_amount)===0) {
      const { rememberExpense }=await import('./expenseRules.js');
      await rememberExpense(db,t,out,actor);
    }
    const left = now.tx.unexplained_amount==null ? null : Number(now.tx.unexplained_amount);
    await db.query(
      `UPDATE bank_transactions SET unexplained_amount = $2, fa_explained = $3, explanation_status = CASE WHEN $3 THEN 'explained' ELSE 'none' END WHERE id = $1`,
      [t.id, left, left!=null && Math.abs(left) < 0.005],
    );
    const accounts = (await db.query('SELECT external_url AS url FROM bank_accounts WHERE entity_id = $1 AND external_url IS NOT NULL', [t.entity_id])).rows;
    await mirrorExplanations(db, client, t.entity_id, { accounts, from: t.dated_on, to: t.dated_on, fetchImpl, cfg, actor, oneDay: true });
  } catch (err) {
    return { saved: true, warning: `Saved in FreeAgent, but it could not be read back: ${err.message}. Press Refresh to catch up.` };
  }
  return { saved: true, line: (await db.query('SELECT id, category, unexplained_amount FROM bank_transactions WHERE id = $1', [t.id])).rows[0] };
}
