import { newId } from './ids.js';
import { audit } from './audit.js';
import { badRequest } from './errors.js';
import { saveBankLine } from './freeagentEdit.js';

export function exactExpense(t,tx,parts,company,category) {
  return t.amount < 0 && t.description?.trim().length >= 4 && !parts.length && !tx.bank_transaction_explanations?.length &&
    tx.url===t.external_url && Number(tx.amount)===Number(t.amount) &&
    Number(tx.unexplained_amount)===Number(t.amount) && tx.dated_on===t.dated_on &&
    (tx.full_description || tx.description)===t.description && !tx.is_locked &&
    !t.statement_id && !['proposed','explained'].includes(t.explanation_status) &&
    company?.sales_tax_registration_status==='Not Registered' &&
    category?.kind==='expense' && !/mortgage|loan|transfer|capital|dividend|payroll|vat|tax payment/i.test(t.description+' '+category.description);
}

export async function rememberExpense(db,t,out,actor) {
  const id=newId();
  await db.query(`INSERT INTO freeagent_expense_rules(id,entity_id,bank_account_id,description,amount,category_url,target_url)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(entity_id,bank_account_id,description,amount)
    DO UPDATE SET id=excluded.id,category_url=excluded.category_url,target_url=excluded.target_url,created_at=now()`,
    [id,t.entity_id,t.bank_account_id,t.description,t.amount,out.category,out.property||out.project||null]);
  await audit(db,{actor,action:'create',recordType:'freeagent_expense_rule',recordId:id,after:{source:t.id}});
}

export async function applyExpenseRules(db,cfg,entityId,ids,fetchImpl) {
  if(!ids.length) return;
  const candidates=await db.query(`SELECT t.id,r.id AS rule_id,r.category_url,r.target_url FROM bank_transactions t
    JOIN freeagent_expense_rules r ON r.bank_account_id=t.bank_account_id AND r.entity_id=t.entity_id AND r.description=t.description AND r.amount=t.amount
    WHERE t.id=ANY($1) AND t.entity_id=$2 AND t.dated_on>r.created_at::date AND t.unexplained_amount=t.amount AND t.match_status='unmatched'
    AND NOT EXISTS (SELECT 1 FROM bank_transactions other WHERE other.bank_account_id=t.bank_account_id AND other.id<>t.id AND other.dated_on=t.dated_on AND other.description=t.description AND other.amount=t.amount)
    AND t.explanation_status='none' AND NOT EXISTS(SELECT 1 FROM approvals WHERE dedupe_key='freeagent_explain:'||t.id AND status IN ('pending','approved'))
    AND NOT EXISTS (SELECT 1 FROM freeagent_rule_attempts tried WHERE tried.transaction_id=t.id)
    ORDER BY t.dated_on,t.id LIMIT 25`,[ids,entityId]);
  for(const r of candidates.rows) {
    const claim=await db.query('INSERT INTO freeagent_rule_attempts(transaction_id,rule_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING transaction_id',[r.id,r.rule_id]);
    if(!claim.rows.length) continue;
    let result='review';
    try {
      const saved=await saveBankLine(db,cfg,r.id,{category:r.category_url,...(r.target_url && {target:r.target_url}),add:true},
        {fetchImpl,actor:'automation',ruleId:r.rule_id});
      if(!saved.warning && saved.line?.unexplained_amount!=null && Number(saved.line.unexplained_amount)===0) result='explained';
    } catch { /* Leave it in Needs review. Never retry an uncertain write. */ }
    await db.query('UPDATE freeagent_rule_attempts SET result=$2 WHERE transaction_id=$1',[r.id,result]);
  }
}

export async function validateExpense(db,client,t,tx,parts,body,ruleId) {
  const {company}=await client.get('/v2/company');
  const category=(await db.query('SELECT kind,description FROM freeagent_categories WHERE entity_id=$1 AND url=$2',[t.entity_id,body.category])).rows[0];
  if(!exactExpense(t,tx,parts,company,category) || body.sales_tax_rate || (body.gross_value!=null && Number(body.gross_value)!==Number(t.amount)))
    throw badRequest('Automatic rules require a whole, unchanged expense with no VAT, splits or transfers.');
  if(ruleId && !(await db.query(`SELECT id FROM freeagent_expense_rules WHERE id=$1 AND entity_id=$2 AND bank_account_id=$3
    AND description=$4 AND amount=$5 AND category_url=$6 AND target_url IS NOT DISTINCT FROM $7`,
    [ruleId,t.entity_id,t.bank_account_id,t.description,t.amount,body.category,body.target||null])).rows.length)
    throw badRequest('Expense rule changed.');
}
