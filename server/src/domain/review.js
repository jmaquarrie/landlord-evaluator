import { booksEntities, booksLines } from './freeagentMirror.js';
// Learning from finished work: refurb costs from past projects, and a review of each project
// against the deal that was planned.
import { LINE_ITEMS, jobOf, summariseRefurbHistory } from '../../../src/lib/refurb.js';
import { budgetVsActual } from './budgets.js';
import { setting } from './settings.js';
import { liveOn, monthlyRent } from './tenancies.js';
import { today } from './ids.js';

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const months = (a, b) => (a && b ? Math.round(((Date.parse(b) - Date.parse(a)) / 86400000 / 30.44) * 10) / 10 : null);

/** Refurb spend on a project's money lines (spend is negative in the ledger), split by line item. */
function spendOf(lines, exclude) {
  let spend = 0;
  const jobs = {};
  for (const l of lines) {
    if (exclude.has(l.category)) continue;
    const amount = -Number(l.amount);
    spend += amount;
    const job = jobOf(`${l.description || ''} ${l.category || ''}`);
    if (job) jobs[job] = (jobs[job] || 0) + amount;
  }
  return { spend: Math.round(spend), jobs };
}

async function projectRows(db, { projectId = null } = {}) {
  const cfg = (await setting(db, 'refurb_history')) || {};
  const exclude = new Set(cfg.excludeCategories || []);
  const projects = (await db.query(
    `SELECT p.id, p.name, p.data, p.deal_id, p.property_id, p.entity_id, p.created_at, EXISTS (SELECT 1 FROM tasks WHERE project_id=p.id) AND NOT EXISTS (SELECT 1 FROM tasks WHERE project_id=p.id AND done_at IS NULL) AS finished, COALESCE(p.data->'baseline'->'inputs', d.data) AS deal
       FROM projects p LEFT JOIN deals d ON d.id = p.deal_id ${projectId ? 'WHERE p.id = $1' : ''}`,
    projectId ? [projectId] : [],
  )).rows;
  const lines = booksLines((await db.query(`SELECT * FROM ledger_lines WHERE project_id IS NOT NULL ${projectId ? 'AND project_id = $1' : ''}`, projectId ? [projectId] : [])).rows, await booksEntities(db));
  const budgets = (await db.query(`SELECT project_id, sum(amount) AS total FROM project_budget_lines ${projectId ? 'WHERE project_id = $1' : ''} GROUP BY project_id`, projectId ? [projectId] : [])).rows;
  return projects.map((p) => {
    const own = lines.filter((l) => l.project_id === p.id);
    const { spend, jobs } = spendOf(own, exclude);
    const budget = Number(budgets.find((b) => b.project_id === p.id)?.total) || null;
    return {
      id: p.id, name: p.name, deal_id: p.deal_id, property_id: p.property_id, entity_id: p.entity_id,
      spend, jobs,
      floorArea: num(p.data?.floorArea) || num(p.deal?.floorArea) || null,
      planned: num(p.deal?.refurbCost) ?? budget,
      budget,
      lines: own,
      project: p,
    };
  });
}

/** Your own refurb prices: £/m², overrun against plan, and per line item. */
export async function refurbHistory(db, entityId = null) {
  const rows = (await projectRows(db)).filter((r) => (!entityId || r.entity_id === entityId) && r.spend > 0 && r.project.data?.type!=='maintenance');
  const completed = summariseRefurbHistory(rows.filter(r=>r.project.finished&&r.project.data?.baseline));
  return {
    ...summariseRefurbHistory(rows),completed,
    rows: rows.map(({ id, name, spend, floorArea, planned, jobs }) => ({
      id, name, spend, floorArea, planned,
      perM2: floorArea ? Math.round(spend / floorArea) : null,
      overrunPercent: planned ? Math.round((spend / planned - 1) * 1000) / 10 : null,
      jobs: Object.fromEntries(Object.entries(jobs).map(([k, v]) => [LINE_ITEMS.find((i) => i.id === k)?.label || k, Math.round(v)])),
    })),
  };
}

/** Planned (the deal) vs actual (money lines, valuation, tenancy, dates) for one project. */
export async function projectReview(db, projectId, { on = today() } = {}) {
  const [r] = await projectRows(db, { projectId });
  if (!r) return null;
  const deal = r.project.deal || null;
  const review = r.project.data?.review || {};
  const prop = r.property_id ? (await db.query('SELECT * FROM properties WHERE id = $1', [r.property_id])).rows[0] : null;
  const valuation = prop ? (await db.query('SELECT amount, valued_on FROM valuations WHERE property_id = $1 ORDER BY valued_on DESC LIMIT 1', [prop.id])).rows[0] : null;
  const tenancies = prop ? (await db.query("SELECT * FROM tenancies WHERE property_id = $1 AND status <> 'ended'", [prop.id])).rows : [];
  const rent = liveOn(tenancies, on).reduce((t, x) => t + (monthlyRent(x) || 0), 0) || null;
  const loans = prop ? (await db.query('SELECT balance FROM loans WHERE property_id = $1', [prop.id])).rows : [];
  const debt = loans.reduce((t, l) => t + (Number(l.balance) || 0), 0) || null;
  const tasks = (await db.query('SELECT done_at FROM tasks WHERE project_id = $1', [r.id])).rows;
  const finished = tasks.length && tasks.every((t) => t.done_at) ? tasks.map((t) => String(t.done_at instanceof Date ? t.done_at.toISOString() : t.done_at).slice(0, 10)).sort().at(-1) : null;
  const startedOn = prop?.acquired_on || String(r.project.created_at instanceof Date ? r.project.created_at.toISOString() : r.project.created_at).slice(0, 10);

  const planned = {
    purchasePrice: num(deal?.purchasePrice) || num(deal?.askingPrice),
    refurbCost: r.planned,
    arv: num(deal?.arv),
    rent: num(deal?.rent),
    monthsToRefi: num(deal?.monthsToRefi),
  };
  const actual = {
    purchasePrice: num(prop?.purchase_price),
    refurbCost: r.spend || null,
    arv: num(review.refinanceValue) || num(valuation?.amount),
    rent,
    monthsToRefi: review.refinancedOn ? months(startedOn, review.refinancedOn) : null,
  };
  const LINES = [
    ['purchasePrice', 'Purchase price', 'lower'],
    ['refurbCost', 'Refurb spend', 'lower'],
    ['arv', 'Value after works', 'higher'],
    ['rent', 'Rent a month', 'higher'],
    ['monthsToRefi', 'Months to refinance', 'lower'],
  ];
  const rows = LINES.map(([key, label, good]) => {
    const p = planned[key];
    const a = actual[key];
    const diff = p != null && a != null ? Math.round((a - p) * 10) / 10 : null;
    return {
      key, label, planned: p, actual: a, diff,
      diffPercent: diff != null && p ? Math.round((diff / p) * 1000) / 10 : null,
      better: diff == null || diff === 0 ? null : good === 'lower' ? diff < 0 : diff > 0,
    };
  });
  const cashIn = (num(prop?.purchase_price) || 0) + (num(prop?.purchase_costs) || 0) + (r.spend || 0);
  const leftIn = prop?.purchase_price ? Math.round(cashIn - (debt || 0)) : null;
  const budget = budgetVsActual(
    (await db.query('SELECT * FROM project_budget_lines WHERE project_id = $1', [r.id])).rows,
    r.lines,
    (await setting(db, 'project_budget')) || {},
  );

  const points = [];
  const pick = (k) => rows.find((x) => x.key === k);
  if (pick('refurbCost').diffPercent != null && Math.abs(pick('refurbCost').diffPercent) >= 5) {
    points.push(`Refurb ${pick('refurbCost').diff > 0 ? 'ran' : 'came in'} ${Math.abs(pick('refurbCost').diffPercent)}% ${pick('refurbCost').diff > 0 ? 'over' : 'under'} plan.`);
  }
  if (pick('arv').diffPercent != null && Math.abs(pick('arv').diffPercent) >= 3) {
    points.push(`Value after works was ${Math.abs(pick('arv').diffPercent)}% ${pick('arv').diff > 0 ? 'above' : 'below'} the estimate.`);
  }
  if (pick('rent').diffPercent != null && Math.abs(pick('rent').diffPercent) >= 3) {
    points.push(`Rent is ${Math.abs(pick('rent').diffPercent)}% ${pick('rent').diff > 0 ? 'above' : 'below'} plan.`);
  }
  if (pick('monthsToRefi').diff != null && Math.abs(pick('monthsToRefi').diff) >= 1) {
    points.push(`Refinance took ${Math.abs(pick('monthsToRefi').diff)} months ${pick('monthsToRefi').diff > 0 ? 'longer' : 'less'} than planned.`);
  }
  for (const b of budget.rows.filter((x) => x.over)) points.push(`${b.category} went over budget by £${Math.round(b.actual - b.budget).toLocaleString('en-GB')}.`);
  const missing = [];
  if (!deal) missing.push('the deal this project came from (link it on the project), for the planned figures');
  if (!prop) missing.push('the property');
  if (!review.refinancedOn) missing.push('the refinance date (below)');

  return {
    project_id: r.id, name: r.name, deal_id: r.deal_id, property_id: r.property_id,
    startedOn, finishedOn: finished, refinancedOn: review.refinancedOn || null,
    rows, leftIn, debt, budget: budget.rows, points, missing, review,
  };
}
