import { FULL_ACCESS } from './access.js';
import { chatJson } from './ai.js';
import { dueItems } from './attention.js';
import { booksReport } from './books.js';
import { badRequest } from './errors.js';
import { booksEntities, booksLines } from './freeagentMirror.js';
import { defaultAgentFor, researchAgent } from './hermes.js';
// Learning from finished work: refurb costs from past projects, and a review of each project
// against the deal that was planned.
import { LINE_ITEMS, jobOf, summariseRefurbHistory } from '../../../src/lib/refurb.js';
import { budgetVsActual } from './budgets.js';
import { netWorth } from './networth.js';
import { setting } from './settings.js';
import { liveOn, monthlyRent } from './tenancies.js';
import { newId, today } from './ids.js';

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

function addDaysIso(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/** Loan renewals (fixed_until or term_end) occurring within the next `days` (default 180 / 6 months). */
export async function upcomingLoanRenewals(db, { entityIds = null, entityId = null, propertyId = null, days = 180, on = today() } = {}) {
  const cutoff = addDaysIso(on, days);
  const params = [cutoff];
  const where = [
    '(p.id IS NULL OR p.status <> \'sold\')',
    '((l.fixed_until IS NOT NULL AND l.fixed_until <= $1) OR (l.term_end IS NOT NULL AND l.term_end <= $1))',
  ];
  if (entityIds) where.push(`l.entity_id = ANY($${params.push(entityIds)})`);
  if (entityId) where.push(`l.entity_id = $${params.push(entityId)}`);
  if (propertyId) where.push(`l.property_id = $${params.push(propertyId)}`);
  const { rows } = await db.query(
    `SELECT l.id, l.entity_id, l.property_id, l.lender, l.product, l.balance, l.rate, l.fixed_until, l.term_end,
            p.name AS property_name
       FROM loans l
       LEFT JOIN properties p ON p.id = l.property_id
      WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(l.fixed_until, l.term_end) ASC`,
    params,
  );
  const out = [];
  for (const l of rows) {
    if (l.fixed_until && l.fixed_until <= cutoff) {
      out.push({
        id: l.id, kind: 'fixed_until', date: l.fixed_until, lender: l.lender, product: l.product,
        balance: Number(l.balance) || 0, rate: l.rate != null ? Number(l.rate) : null,
        property_id: l.property_id, property_name: l.property_name || null, entity_id: l.entity_id,
      });
    }
    if (l.term_end && l.term_end <= cutoff) {
      out.push({
        id: l.id, kind: 'term_end', date: l.term_end, lender: l.lender, product: l.product,
        balance: Number(l.balance) || 0, rate: l.rate != null ? Number(l.rate) : null,
        property_id: l.property_id, property_name: l.property_name || null, entity_id: l.entity_id,
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function londonParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    weekday: get('weekday'),
    hour: Number(get('hour')) % 24,
  };
}

export function weekKeyOf(now = new Date()) {
  const { year, month, day } = londonParts(now);
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function isFriday6pmOrLater(now = new Date()) {
  const { weekday, hour } = londonParts(now);
  return weekday === 'Fri' ? hour >= 18 : weekday === 'Sat' || weekday === 'Sun';
}

export async function resolveSummaryAi(db, env = process.env, first = 'weekly') {
  for (const fn of [first,'finance','chat']) {
    const agentId = await defaultAgentFor(db, fn).catch(() => null);
    if (agentId) {
      try {
        return await researchAgent(db, agentId, env);
      } catch { /* fall through to next option */ }
    }
  }
  const url = env.ASK_AI_URL || env.STATEMENT_AI_URL;
  const model = env.ASK_AI_MODEL || env.STATEMENT_AI_MODEL;
  if (url && model) {
    return { url, model, key: env.ASK_AI_KEY || (env.ASK_AI_URL ? '' : env.STATEMENT_AI_KEY) || '' };
  }
  return null;
}

export function normalizeScope(scopeType, scopeId) {
  const type = ['entity', 'property'].includes(String(scopeType || '').toLowerCase())
    ? String(scopeType).toLowerCase()
    : 'all';
  const id = type === 'all' ? '' : String(scopeId || '').trim();
  if (!id) return { scopeType: 'all', scopeId: '' };
  return { scopeType: type, scopeId: id };
}

export async function monthlyPerformanceMetrics(db, { on = today(), scopeType = 'all', scopeId = '' } = {}) {
  const scope = normalizeScope(scopeType, scopeId);
  const month = on.slice(0, 7);
  const monthStart = `${month}-01`;
  const d = new Date(`${monthStart}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const prevStart = d.toISOString().slice(0, 10);
  const prevEndDate = new Date(`${monthStart}T00:00:00Z`);
  prevEndDate.setUTCDate(0);
  const prevEnd = prevEndDate.toISOString().slice(0, 10);

  let entityIds = [];
  let scopeName = 'All entities';
  let propertyId = null;

  if (scope.scopeType === 'entity') {
    const ent = (await db.query('SELECT id, name FROM entities WHERE id = $1 AND archived_at IS NULL', [scope.scopeId])).rows[0];
    if (!ent) throw badRequest('Entity not found');
    entityIds = [ent.id];
    scopeName = ent.name;
  } else if (scope.scopeType === 'property') {
    const prop = (await db.query('SELECT id, entity_id, name FROM properties WHERE id = $1', [scope.scopeId])).rows[0];
    if (!prop) throw badRequest('Property not found');
    propertyId = prop.id;
    entityIds = prop.entity_id ? [prop.entity_id] : [];
    scopeName = prop.name;
  } else {
    entityIds = (await db.query('SELECT id FROM entities WHERE archived_at IS NULL ORDER BY name')).rows.map((r) => r.id);
  }

  const [curBooks, prevBooks, nw, renewals, due] = await Promise.all([
    booksReport(db, { from: monthStart, to: on, entityIds }),
    booksReport(db, { from: prevStart, to: prevEnd, entityIds }),
    netWorth(db, { at: on, entityIds }),
    propertyId
      ? upcomingLoanRenewals(db, { propertyId, days: 180, on })
      : upcomingLoanRenewals(db, { entityIds, days: 180, on }),
    dueItems(db, { access: FULL_ACCESS, entityId: scope.scopeType === 'entity' ? entityIds[0] : null, propertyId, now: new Date(`${on}T12:00:00Z`) }),
  ]);

  // The same rules as Today and the bell (attention.js).
  const overdueTasks = due.filter((i) => i.type === 'task_due' && i.due_on < on).length;
  const complianceIssues = due.filter((i) => i.type === 'compliance' && i.tone === 'danger').length;

  if (propertyId) {
    const curProp = curBooks.properties.find((p) => p.property_id === propertyId) || { income: 0, costs: 0, net: 0, capital: 0 };
    const prevProp = prevBooks.properties.find((p) => p.property_id === propertyId) || { income: 0, costs: 0, net: 0, capital: 0 };
    const propNw = nw.entities.flatMap((e) => e.properties).find((p) => p.property_id === propertyId) || null;
    return {
      asOf: on,
      month,
      scopeType: scope.scopeType,
      scopeId: scope.scopeId,
      scopeName,
      income: curProp.income,
      costs: curProp.costs,
      net: curProp.net,
      capital: curProp.capital,
      prevMonth: prevStart.slice(0, 7),
      prevIncome: prevProp.income,
      prevCosts: prevProp.costs,
      prevNet: prevProp.net,
      properties: propNw ? 1 : 0,
      portfolioValue: propNw?.value ?? 0,
      debt: propNw?.debt ?? 0,
      cash: null,
      equity: propNw?.equity ?? 0,
      ltv: propNw?.ltv ?? null,
      loanRenewalsNext180Days: renewals.length,
      overdueTasks,
      complianceIssues,
      unexplainedBankLines: curBooks.unexplained.count,
    };
  }

  return {
    asOf: on,
    month,
    scopeType: scope.scopeType,
    scopeId: scope.scopeId,
    scopeName,
    income: curBooks.totals.income,
    costs: curBooks.totals.costs,
    net: curBooks.totals.net,
    capital: curBooks.totals.capital,
    prevMonth: prevStart.slice(0, 7),
    prevIncome: prevBooks.totals.income,
    prevCosts: prevBooks.totals.costs,
    prevNet: prevBooks.totals.net,
    properties: nw.entities.reduce((n, e) => n + e.properties.length, 0),
    portfolioValue: nw.household.value,
    debt: nw.household.debt,
    cash: nw.household.cash,
    equity: nw.household.equity,
    ltv: nw.household.ltv,
    loanRenewalsNext180Days: renewals.length,
    overdueTasks,
    complianceIssues,
    unexplainedBankLines: curBooks.unexplained.count,
  };
}

export async function latestWeeklySummary(db, { now = new Date(), scopeType = 'all', scopeId = '' } = {}) {
  const scope = normalizeScope(scopeType, scopeId);
  const currentWeekKey = weekKeyOf(now);
  const current = (await db.query(
    'SELECT * FROM weekly_summaries WHERE week_key = $1 AND scope_type = $2 AND scope_id = $3',
    [currentWeekKey, scope.scopeType, scope.scopeId],
  )).rows[0] || null;
  const latest = current || (await db.query(
    'SELECT * FROM weekly_summaries WHERE scope_type = $1 AND scope_id = $2 ORDER BY generated_at DESC LIMIT 1',
    [scope.scopeType, scope.scopeId],
  )).rows[0] || null;
  const on = now.toISOString().slice(0,10);
  const metrics = await monthlyPerformanceMetrics(db,{on,...scope});
  const end = new Date(on.slice(0,7)+'-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth()-1);
  end.setUTCDate(0);
  const older = await booksReport(db,{from:end.toISOString().slice(0,7)+'-01',to:end.toISOString().slice(0,10),
    entityIds:scope.scopeType==='entity' ? [scope.scopeId] : (await db.query('SELECT id FROM entities WHERE archived_at IS NULL')).rows.map(r=>r.id)});
  const first=scope.scopeType==='property' ? older.properties.find(p=>p.property_id===scope.scopeId) : older.totals;
  return {
    metrics,months:[
      {month:end.toISOString().slice(0,7),income:first?.income || 0,costs:first?.costs || 0},
      {month:metrics.prevMonth,income:metrics.prevIncome,costs:metrics.prevCosts},
      {month:metrics.month,income:metrics.income,costs:metrics.costs},
    ],
    summary: latest,
    currentWeekKey,
    hasCurrentWeek: Boolean(current),
    due: isFriday6pmOrLater(now),
    scopeType: scope.scopeType,
    scopeId: scope.scopeId,
  };
}

/** What the summary may mention by name. Exact names turn into links on Today (F-363). */
async function namedWork(db, scope, on) {
  const due = await dueItems(db, {
    access: FULL_ACCESS, entityId: scope.scopeType === 'entity' ? scope.scopeId : null, propertyId: scope.scopeType === 'property' ? scope.scopeId : null, now: new Date(`${on}T12:00:00Z`),
  });
  const recipes = scope.scopeType !== 'all' ? [] : (await db.query(`SELECT r.name, x.status, count(*)::int AS runs FROM recipe_runs x JOIN recipes r ON r.id = x.recipe_id
      WHERE x.started_at > $1::date - 7 AND NOT x.dry_run AND x.parent_run_id IS NULL AND NOT coalesce(r.is_one_shot, false) GROUP BY r.name, x.status ORDER BY runs DESC LIMIT 6`, [on])).rows;
  return {
    due: due.filter((i) => i.due_on).sort((a, b) => String(a.due_on).localeCompare(String(b.due_on))).slice(0, 8)
      .map((i) => ({ what: i.title, about: i.project_name || i.property_name || null, due: i.due_on, overdue: i.due_on < on })),
    recipesThisWeek: recipes,
  };
}

export async function generateWeeklySummary(db, { now = new Date(), force = false, scopeType = 'all', scopeId = '', env = process.env, fetchImpl = fetch, actor = 'owner' } = {}) {
  const scope = normalizeScope(scopeType, scopeId);
  const weekKey = weekKeyOf(now);
  const existing = (await db.query(
    'SELECT * FROM weekly_summaries WHERE week_key = $1 AND scope_type = $2 AND scope_id = $3',
    [weekKey, scope.scopeType, scope.scopeId],
  )).rows[0] || null;
  if (existing && !force) {
    return { summary: existing, currentWeekKey: weekKey, hasCurrentWeek: true, generated: false, scopeType: scope.scopeType, scopeId: scope.scopeId };
  }
  const ai = await resolveSummaryAi(db, env);
  if (!ai) {
    throw badRequest('No AI model configured. Choose a Finance or Chat agent in Settings › Hermes chat, or set ASK_AI_URL.');
  }
  const londonDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now);
  const metrics = await monthlyPerformanceMetrics(db, { on: londonDay, scopeType: scope.scopeType, scopeId: scope.scopeId });
  const scopeNote = scope.scopeType === 'all'
    ? 'for the full portfolio'
    : `scoped specifically to the ${scope.scopeType} "${metrics.scopeName}"`;
  const result = await chatJson({
    db,
    ai,
    fetchImpl,
    actor,
    job: 'weekly-summary',
    maxTokens: 450,
    system:
      `You are a concise UK property portfolio analyst. Summarise the current monthly performance ${scopeNote} in 2 to 4 plain-English sentences using UK English and £ figures. Mention income, costs, net cashflow, cash available/equity, and any notable upcoming loan renewals or compliance/task issues if relevant. Use ONLY the supplied metrics; never invent numbers. When you mention a property, project, company or recipe, write its name exactly as given in "named". Return JSON {"summary":"..."}.`,
    user: JSON.stringify({ ...metrics, named: await namedWork(db, scope, londonDay) }),
  });
  const text = typeof result?.summary === 'string' ? result.summary.trim() : '';
  if (!text) throw badRequest('The AI did not return a summary.');
  const row = (await db.query(
    `INSERT INTO weekly_summaries (id, week_key, scope_type, scope_id, generated_at, summary, metrics)
     VALUES ($1, $2, $3, $4, now(), $5, $6)
     ON CONFLICT (week_key, scope_type, scope_id) DO UPDATE SET generated_at = now(), summary = EXCLUDED.summary, metrics = EXCLUDED.metrics
     RETURNING *`,
    [newId(), weekKey, scope.scopeType, scope.scopeId, text, JSON.stringify(metrics)],
  )).rows[0];
  return { summary: row, currentWeekKey: weekKey, hasCurrentWeek: true, generated: true, scopeType: scope.scopeType, scopeId: scope.scopeId };
}

export async function maybeGenerateWeeklySummary(db, { now = new Date(), env = process.env, fetchImpl = fetch } = {}) {
  if (!isFriday6pmOrLater(now)) return { skipped: 'not_due' };
  const weekKey = weekKeyOf(now);
  const existing = (await db.query("SELECT id FROM weekly_summaries WHERE week_key = $1 AND scope_type = 'all' AND scope_id = ''", [weekKey])).rows[0];
  if (existing) return { skipped: 'already_generated', weekKey };
  const ai = await resolveSummaryAi(db, env);
  if (!ai) return { skipped: 'no_ai', weekKey };
  return generateWeeklySummary(db, { now, force: false, scopeType: 'all', scopeId: '', env, fetchImpl, actor: 'scheduler' });
}


