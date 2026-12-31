import { isGeneral } from '../../../src/lib/generalProject.js';
import { booksWhere } from './ledgerPolicy.js';
// Shared by Finance, buyer comparison, Today and the purchase planner.
// All estimates stay with one entity. A potential refinance is never cash today.
export const roundMoney = (n) => Math.round(n * 100) / 100;

export async function cashPositions(db, entities) {
  const ids = entities.map((e) => e.id);
  const accounts = (
    await db.query(
      `SELECT entity_id, name, currency, current_balance, updated_at::date AS on_date
    FROM bank_accounts WHERE entity_id=ANY($1) AND source='freeagent'`,
      [ids],
    )
  ).rows;
  const connections = (
    await db.query(
      `SELECT entity_id, last_sync_at::date AS synced_on, last_error IS NOT NULL AS failed
    FROM freeagent_connections WHERE entity_id=ANY($1)`,
      [ids],
    )
  ).rows;
  return new Map(
    entities.map((e) => {
      const connection = connections.find((c) => c.entity_id === e.id);
      const bank = accounts.filter((a) => a.entity_id === e.id);
      const useBank = !!connection || bank.length > 0;
      const on = useBank ? bank.map((a) => a.on_date).sort()[0] || connection?.synced_on : e.cash_balance_on;
      const missing = [];
      if (useBank) {
        if (!bank.length) missing.push('Sync the FreeAgent bank accounts to check the opening balance.');
        if (connection?.failed) missing.push('The last FreeAgent sync failed. Check the bank balances.');
        for (const a of bank) {
          if (a.current_balance == null) missing.push(a.name + ' has no bank balance.');
          if (a.currency !== 'GBP') missing.push(a.name + ' has no confirmed GBP balance.');
        }
      } else if (e.cash_balance == null) missing.push('Connect FreeAgent or check the saved opening balance.');
      const cash = missing.length
        ? null
        : useBank
          ? roundMoney(bank.reduce((s, a) => s + Number(a.current_balance), 0))
          : Number(e.cash_balance);
      const source = useBank ? 'FreeAgent bank balances' : cash == null ? 'not set' : 'Saved balance';
      return [e.id, { cash, cashOn: on || null, cashSource: source + (on ? ' · ' + on : ''), cashMissing: missing }];
    }),
  );
}

const monthsBetween = (a, b) => {
  const [year, month, day] = a.split('-').map(Number);
  const [y, m, d] = b.split('-').map(Number);
  return Math.max(0, 12 * (y - year) + m - month - (d < day ? 1 : 0));
};

export function commitments(p, at) {
  const completed = !!(p.property_id && p.acquired_on && p.acquired_on <= at);
  const buying = !!(p.deal_id && !completed);
  const closed = Boolean(p.deleted_at) || (!buying && p.total > 0 && p.open === 0) || /^(closed|completed|archived|done)$/i.test(String(p.stage || '').trim());
  const active = !closed && !!(p.open || !p.total || buying);
  // Missing estimates and £0 budgets assume £0 and do not trigger incomplete-cost warnings (F-637, F-640).
  const unpriced = false;
  const spent = roundMoney(Number(p.spent) || 0);
  const effectiveBudget = closed ? spent : (p.budget == null ? 0 : roundMoney(Number(p.budget) || 0));
  const works = active ? Math.max(0, Math.max(effectiveBudget, Number(p.plan?.works) || 0) - spent) : 0;
  const purchase = active && buying && p.plan ? Math.max(0, p.plan.cashIn - p.plan.works) : 0;
  // Financing and empty-property costs are included in the upfront amount.
  // After completion retain only future months. The existing loan schedule
  // already deducts recorded interest in the cashflow forecast.
  const left =
    completed && active && p.plan && !p.refinanced ? Math.max(0, p.plan.months - monthsBetween(p.acquired_on, at)) : 0;
  const carry = left > 0 ? (left / p.plan.months) * (p.plan.holding + (p.has_loan ? 0 : p.plan.bridgeInterest)) : 0;
  return {
    ...p,
    budget: effectiveBudget,
    closed,
    completed,
    buying,
    unpriced,
    active,
    works: roundMoney(works),
    purchase: roundMoney(purchase),
    carry: roundMoney(carry),
    commitment: roundMoney(purchase + works + carry),
  };
}

export async function projectFunding(db, ids, at) {
  const rows = (
    await db.query(
      `SELECT p.id,p.name,p.entity_id,p.property_id,p.deal_id,p.deleted_at,p.stage,
    p.data->'baseline'->'brr' AS plan, p.data->'review'->>'lessons' AS lessons, prop.acquired_on,
    EXISTS(SELECT 1 FROM loans l WHERE l.property_id=p.property_id AND l.entity_id=p.entity_id AND l.balance>0
           AND (l.term_end IS NULL OR l.term_end>=$2)) AS has_loan,
    (SELECT sum(amount) FROM project_budget_lines WHERE project_id=p.id) AS budget,
    COALESCE((SELECT sum(-l.amount) FROM ledger_lines l
      WHERE l.project_id=p.id AND l.entity_id=p.entity_id AND l.date<=$2
      AND (p.property_id IS NULL OR p.property_id=l.property_id)
      AND ${booksWhere('l')}),0) AS spent,
    t.open,t.total,t.refinanced,t.refi_due
    FROM projects p LEFT JOIN properties prop ON prop.id=p.property_id
    CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE done_at IS NULL)::int AS open, count(*)::int AS total,
      count(*) FILTER (WHERE data->>'key' IN ('refi-complete','refi') AND done_at::date<=$2)>0 AS refinanced,
      min(due_on) FILTER (WHERE data->>'key' IN ('refi-complete','refi') AND done_at IS NULL) AS refi_due
      FROM tasks WHERE project_id=p.id) t
    WHERE p.entity_id=ANY($1) ORDER BY p.name,p.id`,
      [ids, at],
    )
  ).rows;
  return rows.filter(p=>!isGeneral(p.id)).map((p) => commitments(p, at));
}

export function headroom(position, reserve, projects) {
  const committed = roundMoney(projects.reduce((n, p) => n + p.commitment, 0));
  const incomplete = projects.filter((p) => p.unpriced).map((p) => p.name);
  const knownHeadroom = position.cash == null ? null : roundMoney(position.cash - reserve - committed);
  return { committed, incomplete, knownHeadroom, availableToday: incomplete.length ? null : knownHeadroom };
}

/**
 * What each open project is expected to cost and still needs, as Today and the capital planner count it.
 * Buying and holding are what is left to pay; works are the whole estimate, with what is spent beside them.
 */
export async function projectCosts(db, { entityIds, on }) {
  const owners = new Map((await db.query('SELECT id, name, color FROM entities WHERE archived_at IS NULL AND ($1::text[] IS NULL OR id = ANY($1)) ORDER BY name', [entityIds])).rows.map((e) => [e.id, e]));
  const projects = (await projectFunding(db, [...owners.keys()], on)).filter((p) => p.active).map((p) => {
    const works = roundMoney(Math.max(Number(p.budget) || 0, Number(p.plan?.works) || 0));
    const spent = roundMoney(Number(p.spent) || 0);
    return {
      id: p.id, name: p.name, entity_id: p.entity_id, entity_name: owners.get(p.entity_id).name, entity_color: owners.get(p.entity_id).color,
      unpriced: p.unpriced, buying: p.purchase, works, holding: p.carry, estimate: roundMoney(p.purchase + works + p.carry),
      spent, over: p.unpriced ? 0 : Math.max(0, roundMoney(spent - works)), needed: p.commitment,
    };
  }).sort((a, b) => b.needed - a.needed || a.name.localeCompare(b.name));
  const total = (key) => roundMoney(projects.reduce((t, p) => t + p[key], 0));
  return { on, projects, totals: { count: projects.length, unpriced: projects.filter((p) => p.unpriced).length, estimate: total('estimate'), spent: total('spent'), needed: total('needed') } };
}
