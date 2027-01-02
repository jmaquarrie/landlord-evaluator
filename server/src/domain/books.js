import { balances } from '../../../src/lib/finance/overview.js';
import { today } from './ids.js';
import { round2 } from '../../../src/lib/finance/payments.js';
// The books, as FreeAgent has them: lines by month, category and property, bank balances and
// what is still to explain in FreeAgent. Feeds Finance > Overview, Finance > Transactions and
// Dashboards. For entities not connected to FreeAgent, the app's own ledger lines are used.
import { setting } from './settings.js';
import { booksEntities, booksLines, isBorrowing, isIncome, isRentPosting, performanceLine } from './ledgerPolicy.js';

export async function bookLines(db, { ids, from, to, connected }) {
  connected ??= await booksEntities(db);
  const mappings = (await setting(db,'freeagent_categories'))?.map || {};
  const lines = ids.length ? booksLines((await db.query(
    `SELECT l.id, l.entity_id, l.property_id, l.date, l.amount, l.category, l.capital_or_revenue, l.source, l.description, l.flow, l.property_by, l.fa_category_url, fc.nominal_code, t.id AS bank_id, p.name AS property_name
       FROM ledger_lines l LEFT JOIN properties p ON p.id = l.property_id AND p.entity_id=l.entity_id
       LEFT JOIN freeagent_categories fc ON fc.entity_id=l.entity_id AND fc.url=l.fa_category_url
       LEFT JOIN bank_transactions t ON t.entity_id=l.entity_id AND t.external_url=l.fa_transaction_url
      WHERE l.date >= $1 AND l.date <= $2 AND l.entity_id = ANY($3) ORDER BY l.date DESC`,
    [from, to, ids],
  )).rows, connected) : [];
  for (const line of lines) {
    const codes = Object.entries(mappings[line.entity_id] || {}).filter(([key])=>/^rent(?:al)?(?: income)?$/i.test(key)).map(([,code])=>code);
    if (line.fa_category_url && codes.length) line.rent_category = codes.includes(line.fa_category_url) || codes.includes(line.nominal_code);
  }
  return lines;
}

export async function booksReport(db, { from, to, entityIds, detail, propertyId }) {
  const ids = entityIds || (await db.query('SELECT id FROM entities')).rows.map((r) => r.id);
  const connected = await booksEntities(db);
  const postings = await bookLines(db, { ids, from, to, connected });
  const lines=propertyId && ['overview','trend'].includes(detail) ? postings.filter(l=>l.property_id===propertyId) : postings;
  if (detail === 'rent' || detail === 'profit') {
    return { lines: lines.filter(l => (!propertyId || propertyId === l.property_id) && performanceLine(l, detail)) };
  }
  const months = new Map();
  for (let d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCMonth(d.getUTCMonth() + 1)) {
    months.set(d.toISOString().slice(0, 7), { month: d.toISOString().slice(0, 7), income: 0, costs: 0, capital: 0 });
  }
  const spend = new Map();
  const cats = new Map();
  const props = new Map();
  let income = 0;
  let costs = 0;
  let capital = 0;
  for (const l of lines) {
    const amt = Number(l.amount);
    const m = months.get(String(l.date).slice(0, 7));
    const pKey = l.property_id || '';
    if (!props.has(pKey)) props.set(pKey, { property_id: l.property_id, name: l.property_name || 'Not tied to a property', rent: 0, income: 0, costs: 0, capital: 0 });
    const p = props.get(pKey);
    if (l.capital_or_revenue === 'capital') {
      if (isBorrowing(l)) continue;
      capital += -amt;
      p.capital += -amt;
      if (m) m.capital += -amt;
      continue;
    }
    if (isIncome(l)) {
      income += amt;
      p.income += amt;
      if (isRentPosting(l)) p.rent += amt;
      if (m) m.income += amt;
    } else {
      if(detail==='overview' && /\b(repairs?|maintenance)\b/i.test(l.category)) p.maintenance=round2((p.maintenance||0)-amt);
      spend.set(l.category,(spend.get(l.category)||0)-amt);
      costs += -amt;
      p.costs += -amt;
      if (m) m.costs += -amt;
    }
    cats.set(l.category, (cats.get(l.category) || 0) + amt);
  }
  const monthly = [...months.values()].map(m=>({...m,income:round2(m.income),costs:round2(m.costs),capital:round2(m.capital),net:round2(m.income-m.costs)}));
  if(detail==='trend') return {from,to,months:monthly};
  const bank = ids.length ? (await db.query(
    `SELECT a.entity_id, a.name, a.currency, a.current_balance, a.updated_at,
            (SELECT count(*)::int FROM bank_transactions t WHERE t.bank_account_id = a.id AND coalesce(t.unexplained_amount, 0) <> 0) AS unexplained
       FROM bank_accounts a WHERE a.entity_id = ANY($1) ORDER BY a.name`, [ids],
  )).rows : [];
  const unexplained = ids.length ? (await db.query(
    `SELECT count(*)::int AS n, coalesce(sum(abs(unexplained_amount)), 0) AS total,
      (SELECT sum(amount) FROM bank_transactions WHERE entity_id=ANY($1) AND dated_on BETWEEN $2 AND $3) AS movement
      FROM bank_transactions WHERE entity_id = ANY($1) AND coalesce(unexplained_amount, 0) <> 0`, [ids,from,to],
  )).rows[0] : { n: 0, total: 0 };
  const sync = ids.length ? (await db.query(
    'SELECT entity_id, company_name, books_from, last_sync_at, last_error, books_note, subdomain FROM freeagent_connections WHERE entity_id = ANY($1)', [ids],
  )).rows : [];
  let history=[];
  if(detail==='overview' && !propertyId && sync.length && sync.length===ids.length &&
    sync.every(c=>c.books_from && !c.last_error && bank.some(a=>a.entity_id===c.entity_id)) &&
    bank.every(a=>a.current_balance!=null && a.currency==='GBP')) {
    const on=today();
    const changes=await db.query(`SELECT to_char(dated_on,'YYYY-MM') AS month,sum(amount) AS amount
      FROM bank_transactions WHERE entity_id=ANY($1) AND dated_on BETWEEN $2::date-interval '6 months' AND $2::date GROUP BY 1`,[ids,on]);
    history=balances(bank.reduce((s,a)=>s+Number(a.current_balance),0),changes.rows,on.slice(0,7),sync.map(c=>c.books_from).sort().at(-1));
  }
  return {
    ...(detail==='overview' && {history,spend:[...spend].map(([category,value])=>({category,value:round2(value)})).sort((a,b)=>b.value-a.value)}),
    from,
    to,
    connected: sync,
    bankMovement: propertyId || unexplained.movement==null ? null : Number(unexplained.movement),
    notConnected: ids.filter((id) => !connected.has(id)),
    totals: { income: round2(income), costs: round2(costs), net: round2(income - costs), capital: round2(capital) },
    months: monthly,
    categories: [...cats.entries()].map(([category, amount]) => ({ category, amount: round2(amount) })).sort((a, b) => a.amount - b.amount),
    properties: [...props.values()]
      .map((p) => ({ ...p, rent: round2(p.rent), income: round2(p.income), costs: round2(p.costs), capital: round2(p.capital), net: round2(p.income - p.costs) }))
      .sort((a, b) => (a.property_id ? 0 : 1) - (b.property_id ? 0 : 1) || b.income - a.income),
    bank: bank.map((b) => ({ ...b, current_balance: b.current_balance == null ? null : Number(b.current_balance) })),
    unexplained: { count: unexplained.n, total: round2(Number(unexplained.total)) },
    lineCount: lines.length,
    ...(detail==='property' && propertyId && {lines:lines.filter(l=>l.property_id===propertyId), untied: await untiedLines(db, lines, propertyId)}),
    ...(['income','costs'].includes(detail) && {lines:lines.filter(l=>
      (!propertyId || l.property_id===propertyId) && l.capital_or_revenue!=='capital' && isIncome(l)===(detail==='income'))}),
  };
}

/**
 * FreeAgent lines of whoever owned the property then, that no property has yet. Shown on the property's
 * Money page, because a bare £0 there would hide rent that is in the books. Lines the owner has put down
 * as not for one property are left out.
 */
async function untiedLines(db, lines, propertyId) {
  const spans = (await db.query('SELECT entity_id, owned_from::text AS f, owned_to::text AS t FROM property_ownership WHERE property_id = $1', [propertyId])).rows;
  return lines.filter((l) => {
    const on = String(l.date).slice(0, 10);
    return l.source === 'freeagent' && !l.property_id && l.property_by !== 'hand' && spans.some((s) => s.entity_id === l.entity_id && s.f <= on && (!s.t || s.t >= on));
  });
}

/** Bank lines from FreeAgent with their categories, newest first. */
export async function bankLines(db, { entityIds, from = null, to = null, q = null, status = null, limit = 500 }) {
  if (!entityIds.length) return [];
  const params = [entityIds];
  const where = ['t.entity_id = ANY($1)'];
  if (from) where.push(`t.dated_on >= $${params.push(from)}`);
  if (to) where.push(`t.dated_on <= $${params.push(to)}`);
  if (q) {
    const p = params.push(`%${q}%`);
    where.push(`(t.description ILIKE $${p} OR t.category ILIKE $${p})`);
  }
  if (status === 'unexplained') where.push('coalesce(t.unexplained_amount, 0) <> 0');
  if (status === 'explained') where.push('t.unexplained_amount = 0');
  return (await db.query(
    `SELECT t.id, t.entity_id, t.dated_on, t.amount, t.description, t.category, t.unexplained_amount, t.external_url,
            a.name AS account_name, c.subdomain, attempted.result AS rule_result,
            CASE WHEN t.unexplained_amount=t.amount AND t.amount<0 AND length(trim(t.description))>=4 THEN
              (SELECT CASE WHEN count(*)>=2 AND count(category)=count(*) AND min(category)=max(category) THEN min(category) END
               FROM (SELECT prior.category FROM bank_transactions prior WHERE prior.bank_account_id=t.bank_account_id
                 AND md5(prior.description)=md5(t.description) AND prior.description=t.description AND prior.amount<0 AND prior.dated_on<t.dated_on
                 AND prior.fa_explained AND prior.unexplained_amount=0 ORDER BY prior.dated_on DESC,prior.id LIMIT 5) recent)
            END AS previous_category,
            (SELECT string_agg(DISTINCT p.name, ', ' ORDER BY p.name) FROM ledger_lines l
             JOIN properties p ON p.id=l.property_id AND p.entity_id=l.entity_id
             WHERE l.entity_id=t.entity_id AND l.fa_transaction_url=t.external_url) AS property_name
       FROM bank_transactions t JOIN bank_accounts a ON a.id = t.bank_account_id
       LEFT JOIN freeagent_rule_attempts attempted ON attempted.transaction_id=t.id
       LEFT JOIN freeagent_connections c ON c.entity_id = t.entity_id
      WHERE ${where.join(' AND ')} ORDER BY t.dated_on DESC, t.id LIMIT ${Math.min(Number(limit) || 500, 5000)}`,
    params,
  )).rows;
}
