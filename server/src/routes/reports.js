// Reports: profit and loss and MTD figures.
//   GET /api/reports/pnl?tax_year=2026 | ?from=&to=  [&entity_id=]   JSON
//   GET /api/reports/pnl.csv?...                                      one row per property
//   GET /api/reports/mtd?tax_year=2026                                owner only
//   GET /api/reports/lender-pack?at=&entity_id=                      schedule, assets and liabilities
//   GET /api/reports/capital-plan?at=&entity_id=&targetLtvPercent=...  owner only
//   GET /api/reports/cashflow?entity_id=&months=12&rateRisePoints=&voidMonthsPerProperty=&rentDropPercent=&bigRepairGbp=&stressFixed=
//   GET /api/reports/books?from=&to=|tax_year=[&entity_id=]           FreeAgent books: months, categories, properties, bank
//   GET /api/reports/bank-lines?from=&to=&q=&status=explained|unexplained[&entity_id=]
//   GET /api/reports/balance-sheet?tax_year=|from=&to=&granularity=full|month|quarter[&entity_id=]
//   GET /api/reports/performance?[entity_id=]                        the whole portfolio: returns, verdict, checks, trend
//   GET /api/reports/project-costs?[entity_id=]                       open projects: estimate, spent, still needed
//   GET /api/reports/vacancies?tax_year=|from=&to=[&entity_id=]
// Members see only the entities they can read, and no per-person figures.
import { badRequest } from '../domain/errors.js';
import { requireOwner } from '../domain/access.js';
import { balanceSheet, mtdPack, profitAndLoss, taxYearOf, vacancyReport } from '../domain/reports.js';
import { rentPosition } from '../domain/financePosition.js';
import { today } from '../domain/ids.js';
import { accessOf } from './records.js';
import { forecastFor } from '../domain/cashflow.js';
import { performance } from '../domain/performance.js';
import { netWorth } from '../domain/networth.js';
import { projectCosts } from '../domain/capital.js';
import { can } from '../domain/areaRules.js';
import { capitalPlan, lenderPack } from '../domain/lending.js';
import { agentScorecard } from '../domain/scorecard.js';
import { bankLines, booksReport } from '../domain/books.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function rangeOf(q) {
  if (q.from || q.to) {
    if (!ISO.test(q.from || '') || !ISO.test(q.to || '')) throw badRequest('from and to must be YYYY-MM-DD');
    return { from: q.from, to: q.to, label: `${q.from} to ${q.to}`, startYear: taxYearOf(q.from).startYear };
  }
  const year = q.tax_year ? Number(q.tax_year) : taxYearOf(today()).startYear;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw badRequest('tax_year is the year it starts, e.g. 2026 for 2026/27');
  const t = taxYearOf(`${year}-04-06`);
  return { from: t.start, to: t.end, label: t.label, startYear: t.startYear };
}

const csvCell = (v) => {
  if (typeof v === 'number') return String(v);
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
};

export default async function reportRoutes(app, { db }) {
  const build = async (req) => {
    const access = accessOf(req);
    const range = rangeOf(req.query);
    let entityIds = req.query.entity_id ? [String(req.query.entity_id)] : null;
    if (!access.isOwner) entityIds = (entityIds || [...access.read]).filter((id) => access.read.has(id));
    const pnl = await profitAndLoss(db, { from: range.from, to: range.to, entityIds });
    return { ...pnl, label: range.label, persons: access.isOwner && !req.query.entity_id ? pnl.persons : [] };
  };

  app.get('/api/reports/pnl', build);

  const readable = async (req) => {
    const access = accessOf(req);
    let ids = req.query.entity_id ? [String(req.query.entity_id)] : (await db.query('SELECT id FROM entities ORDER BY name')).rows.map((r) => r.id);
    if (!access.isOwner) ids = ids.filter((id) => access.read.has(id));
    return ids;
  };
  app.get('/api/reports/books', async (req) => {
    const range = rangeOf(req.query);
    return { ...(await booksReport(db, { from: range.from, to: range.to, entityIds: await readable(req),
      detail:req.query.detail,propertyId:req.query.property_id })), label: range.label };
  });
  app.get('/api/reports/rent-position', async req => {
    const month=req.query.month || today().slice(0,7);
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || month>today().slice(0,7)) throw badRequest('Choose a current or previous month');
    let ids=await readable(req);
    const propertyId=req.query.property_id || null;
    if (propertyId) ids=(await db.query('SELECT entity_id FROM properties WHERE id=$1 AND entity_id=ANY($2)',[propertyId,ids])).rows.map(r=>r.entity_id);
    return rentPosition(db,{ids,month,propertyId});
  });

  app.get('/api/reports/bank-lines', async (req) => {
    for (const k of ['from', 'to']) if (req.query[k] && !ISO.test(req.query[k])) throw badRequest(`${k} must be YYYY-MM-DD`);
    return bankLines(db, {
      entityIds: await readable(req), from: req.query.from || null, to: req.query.to || null,
      q: req.query.q ? String(req.query.q).slice(0, 100) : null, status: req.query.status || null, limit: req.query.limit,
    });
  });

  app.get('/api/reports/balance-sheet', async (req) => {
    const access = accessOf(req);
    const range = rangeOf(req.query);
    const granularity = req.query.granularity ? String(req.query.granularity) : 'full';
    if (!['full', 'month', 'quarter'].includes(granularity)) throw badRequest('granularity must be full, month or quarter');
    let entityIds = req.query.entity_id ? [String(req.query.entity_id)] : null;
    if (!access.isOwner) entityIds = (entityIds || [...access.read]).filter((id) => access.read.has(id));
    const r = await balanceSheet(db, { from: range.from, to: range.to, startYear: range.startYear, granularity, entityIds });
    return access.isOwner && !req.query.entity_id ? r : { ...r, persons: [] }; // as net worth: no per-person view for members
  });

  app.get('/api/reports/performance', async (req) => performance(db, { entityIds: await readable(req) }));

  app.get('/api/reports/project-costs', async (req) => {
    const r = await projectCosts(db, { entityIds: await readable(req), on: today() });
    // Someone with Finance but not Work gets the total, not which projects there are.
    return can(accessOf(req), 'work') ? r : { ...r, projects: null };
  });

  app.get('/api/reports/vacancies', async (req) => {
    const access = accessOf(req);
    const range = rangeOf(req.query);
    let entityIds = req.query.entity_id ? [String(req.query.entity_id)] : null;
    if (!access.isOwner) entityIds = (entityIds || [...access.read]).filter((id) => access.read.has(id));
    return vacancyReport(db, { from: range.from, to: range.to, entityIds });
  });

  app.get('/api/reports/pnl.csv', async (req, reply) => {
    const r = await build(req);
    const cats = [...new Set(r.entities.flatMap((e) => e.properties.flatMap((p) => Object.keys(p.byCategory))))].sort();
    const rows = [['Entity', 'Property', 'Income', 'Expenses', 'Finance costs', 'Profit', 'Capital spend', ...cats]];
    for (const e of r.entities) {
      for (const p of e.properties) rows.push([e.name, p.name, p.income, p.expenses, p.financeCosts, p.profit, p.capital, ...cats.map((c) => p.byCategory[c] ?? '')]);
      rows.push([e.name, 'TOTAL', e.totals.income, e.totals.expenses, e.totals.financeCosts, e.totals.profit, e.totals.capital, ...cats.map((c) => e.totals.byCategory[c] ?? '')]);
    }
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="profit-and-loss-${r.from}-to-${r.to}.csv"`);
    return rows.map((row) => row.map(csvCell).join(',')).join('\n');
  });

  app.get('/api/reports/cashflow', async (req) => {
    const access = accessOf(req);
    const months = Math.min(60, Math.max(1, Number(req.query.months) || 12));
    const stress = {};
    for (const k of ['rateRisePoints', 'voidMonthsPerProperty', 'rentDropPercent', 'bigRepairGbp']) {
      if (req.query[k] !== undefined && req.query[k] !== '') {
        const v = Number(req.query[k]);
        if (!Number.isFinite(v) || v < 0) throw badRequest(`${k} must be a number, 0 or more`);
        stress[k] = v;
      }
    }
    if (req.query.stressFixed !== undefined) stress.stressFixed = req.query.stressFixed === 'true';
    let ids = req.query.entity_id ? [String(req.query.entity_id)] : (await db.query('SELECT id FROM entities WHERE archived_at IS NULL ORDER BY name')).rows.map((r) => r.id);
    if (!access.isOwner) ids = ids.filter((id) => access.read.has(id));
    const out = [];
    for (const id of ids) out.push(await forecastFor(db, id, { from: today(), months, stress }));
    return out;
  });

  // Value, debt and equity on a date (default today). Members: their entities, no per-person view.
  app.get('/api/reports/net-worth', async (req) => {
    const access = accessOf(req);
    const at = req.query.at || today();
    if (!ISO.test(at)) throw badRequest('at must be YYYY-MM-DD');
    let entityIds = req.query.entity_id ? [String(req.query.entity_id)] : null;
    if (!access.isOwner) entityIds = (entityIds || [...access.read]).filter((id) => access.read.has(id));
    const r = await netWorth(db, { at, entityIds });
    return access.isOwner && !req.query.entity_id ? r : { ...r, persons: [] };
  });

  // Portfolio schedule, assets and liabilities, rental cover. Members: their entities only.
  app.get('/api/reports/lender-pack', async (req) => {
    const access = accessOf(req);
    const at = req.query.at || today();
    if (!ISO.test(at)) throw badRequest('at must be YYYY-MM-DD');
    let entityIds = req.query.entity_id ? [String(req.query.entity_id)] : null;
    if (!access.isOwner) entityIds = (entityIds || [...access.read]).filter((id) => access.read.has(id));
    return lenderPack(db, { at, entityIds });
  });

  // Cash above reserve plus equity release, with what-if overrides of the capital_planner setting.
  app.get('/api/reports/capital-plan', async (req) => {
    requireOwner(accessOf(req));
    const at = req.query.at || today();
    if (!ISO.test(at)) throw badRequest('at must be YYYY-MM-DD');
    const overrides = {};
    for (const k of ['targetLtvPercent', 'stressRatePercent', 'icrCompanyPercent', 'icrPersonalPercent', 'refinanceCostGbp', 'minReleaseGbp', 'dealCashNeededGbp']) {
      if (req.query[k] !== undefined && req.query[k] !== '') {
        const v = Number(req.query[k]);
        if (!Number.isFinite(v) || v < 0) throw badRequest(`${k} must be a number, 0 or more`);
        overrides[k] = v;
      }
    }
    if (overrides.targetLtvPercent > 100) throw badRequest('targetLtvPercent is at most 100');
    return capitalPlan(db, { at, entityIds: req.query.entity_id ? [String(req.query.entity_id)] : null, overrides });
  });

  // Letting agent scorecard (owner only): rent collected, fees, repairs, certificates, timing.
  app.get('/api/reports/agent-scorecard', async (req) => {
    requireOwner(accessOf(req));
    const months = Math.min(36, Math.max(1, Number(req.query.months) || 12));
    return agentScorecard(db, { months });
  });

  app.get('/api/reports/mtd', async (req) => {
    requireOwner(accessOf(req));
    const year = req.query.tax_year ? Number(req.query.tax_year) : taxYearOf(today()).startYear;
    if (!Number.isInteger(year)) throw badRequest('tax_year is the year it starts, e.g. 2026');
    return mtdPack(db, { startYear: year });
  });
}
