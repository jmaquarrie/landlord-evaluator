import { ENROL_RECORD_BY_KEY } from '../../../src/lib/recipeEnrolment.js';
import { calculate, numeric, round, scoreRecord } from '../../../src/lib/dataAutomation.js';
import { recordOptionLabel } from '../../../src/lib/recordLabel.js';
import { analyseDeal } from '../../../src/lib/analyse.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions } from '../../../src/lib/defaults.js';
import { projectFunding } from './capital.js';
import { capitalPlan } from './lending.js';
import { resource } from './records.js';
import { agentScorecard } from './scorecard.js';

const group = (rows, key) => {
  const map = new Map();
  for (const row of rows) {
    const id = row[key];
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return (id) => map.get(id) || [];
};
const day = (v) => new Date(v).toISOString().slice(0, 10);
const percentage = (a, b) => (b > 0 && a != null ? round((100 * a) / b) : null);
export async function profiles(db, type, rules, on, recordId = null) {
  const rows = async (sql) => (await db.query(sql)).rows;
  const r = resource(ENROL_RECORD_BY_KEY[type].path);
  const records = (await db.query('SELECT * FROM ' + r.table + ' WHERE true'
    + (r.softDelete ? ' AND deleted_at IS NULL' : '') + (recordId ? ' AND id=$1' : ''), recordId ? [recordId] : [])).rows;
  const days = (date) => (date ? Math.round((Date.parse(day(date)) - Date.parse(on)) / 86400000) : null);
  const index = async (sql, key = 'property_id') => group(await rows(sql), key);
  const byId = new Map(records.map((rec) => [rec.id, rec]));
  for (const rec of records) {
    rec.label = String(recordOptionLabel(type, rec) || rec.name || rec.title || rec.id);
    rec.metrics = {};
    rec.reasons = {};
  }
  if (type === 'property' || type === 'contact') {
    const { agents } = await agentScorecard(db, { on });
    const scores = new Map(agents.filter((a) => a.statements).map((a) => [a.contact_id, a]));
    for (const rec of records) {
      const agent = scores.get(type === 'contact' ? rec.id : rec.letting_agent_id);
      rec.metrics.agentScore = agent?.score ?? null;
      if (agent) rec.reasons.agentScore = agent.reasons;
    }
  }
  if (type === 'property') {
    const valuations = await index('SELECT * FROM valuations ORDER BY valued_on DESC,id');
    const loans = await index('SELECT * FROM loans ORDER BY fixed_until,id');
    const policies = await index('SELECT * FROM insurance_policies ORDER BY renews_on DESC NULLS LAST');
    const checks = await index('SELECT * FROM compliance_items');
    const repairs = await index(
      "SELECT p.property_id FROM tasks t JOIN projects p ON p.id=t.project_id WHERE p.deleted_at IS NULL AND t.done_at IS NULL AND (t.plan_location IS NOT NULL OR p.data->>'type'='maintenance')",
    );
    const { booksWhere } = await import('./freeagentMirror.js');
    const costs = new Map(
      (
        await db.query(
          `SELECT property_id, -sum(amount) AS total FROM ledger_lines l
      WHERE category='Repairs' AND date BETWEEN $1 AND $2 AND ${booksWhere('l')} GROUP BY property_id`,
          [on.slice(0, 4) + '-01-01', on],
        )
      ).rows.map((l) => [l.property_id, l.total]),
    );
    const capital = new Map((await capitalPlan(db, { at: on })).entities.map((e) => [e.entity_id, e.availableToday]));
    const { booksReport } = await import('./books.js');
    const books = await booksReport(db, { from: on.slice(0, 8) + '01', to: on });
    const lines = new Map(books.properties.map((p) => [p.property_id, p]));
    for (const p of records) {
      const mine = loans(p.id).filter((l) => l.entity_id === p.entity_id);
      const next = mine.find((l) => l.fixed_until >= on);
      const debt =
        mine.length && mine.every((l) => l.balance != null) ? round(mine.reduce((n, l) => n + Number(l.balance), 0)) : null;
      const valuation = numeric(valuations(p.id).find((v) => v.valued_on <= on)?.amount ?? p.purchase_price);
      const equity = valuation != null && debt != null ? round(valuation - debt) : null;
      Object.assign(p.metrics, {
        capital: capital.get(p.entity_id) ?? null,
        repairs: costs.get(p.id) ?? null,
        valuation,
        debt,
        equity,
        ltv: percentage(debt, valuation),
        refinance: percentage(equity, valuation),
        renewalDays: days(next?.fixed_until),
        rate: next?.rate ?? null,
        insuranceDays: days(policies(p.id).find((i) => i.entity_id === p.entity_id)?.renews_on),
        monthlyNet: lines.get(p.id)?.net ?? null,
        openRepairs: repairs(p.id).length,
        overdue: checks(p.id).length ? checks(p.id).filter((c) => c.next_due && c.next_due < on).length : null,
      });
    }
  }
  if (type === 'contact' || type === 'project') {
    const tasks = await index(
      'SELECT t.* FROM tasks t JOIN projects p ON p.id=t.project_id WHERE p.deleted_at IS NULL',
      type === 'contact' ? 'owner_contact_id' : 'project_id',
    );
    const funding =
      type === 'project'
        ? new Map(
            (await projectFunding(db, [...new Set(records.map((r) => r.entity_id).filter(Boolean))], on)).map((p) => [
              p.id,
              p,
            ]),
          )
        : null;
    const managed = type === 'contact' && (await index('SELECT letting_agent_id FROM properties', 'letting_agent_id'));
    for (const rec of records) {
      const all = tasks(rec.id),
        open = all.filter((t) => !t.done_at),
        dated = all.filter((t) => t.done_at && t.due_on);
      const fund = funding?.get(rec.id);
      if (fund)
        Object.assign(rec.metrics, {
          budget: fund.budget,
          spent: fund.spent,
          variance: fund.budget != null ? round(fund.budget - fund.spent) : null,
        });
      Object.assign(
        rec.metrics,
        type === 'project'
          ? {
              outstanding: open.length,
              overdue: open.filter((t) => t.due_on && t.due_on < on).length,
              progress: percentage(all.length - open.length, all.length),
            }
          : {
              managed: managed(rec.id).length,
              assigned: all.length,
              onTime: percentage(dated.filter((t) => day(t.done_at) <= t.due_on).length, dated.length),
            },
      );
    }
  }
  if (type === 'deal') {
    const state = Object.fromEntries(
      (await rows("SELECT key,value FROM app_state WHERE key IN ('assumptions','buyBox')")).map((r) => [r.key, r.value]),
    );
    const assumptions = mergeAssumptions(DEFAULT_ASSUMPTIONS, state.assumptions || {});
    const visits = await index("SELECT deal_id FROM viewings WHERE event_type='viewing' AND status<>'cancelled'", 'deal_id');
    for (const rec of records) {
      const data = rec.data || {},
        ask = numeric(data.askingPrice),
        price = numeric(data.purchasePrice),
        rent = numeric(data.rent);
      rec.metrics.dealScore = null;
      if ((price || ask) > 0 && data.arv > 0 && rent > 0) {
        const analysis = analyseDeal(data, assumptions, { ...DEFAULT_BUY_BOX, ...state.buyBox });
        rec.metrics.dealScore = analysis.score;
        rec.reasons.dealScore = analysis.scoreParts.map(
          (x) => x.label + ' · ' + Math.round(x.points) + '/' + x.max + ' · ' + x.detail,
        );
      }
      Object.assign(rec.metrics, {
        viewingCount: visits(rec.id).length,
        daysOpen: rec.created_at ? -days(rec.created_at) : null,
        discount: price > 0 ? percentage(ask - price, ask) : null,
        grossYield: rent > 0 ? percentage(rent * 12, price || ask) : null,
      });
    }
  }
  if (type === 'company') {
    const contacts = await index('SELECT company_id FROM contacts WHERE deleted_at IS NULL', 'company_id');
    for (const rec of records) rec.metrics.contacts = contacts(rec.id).length;
  }
  if (type === 'task' || type === 'viewing') {
    const task = type === 'task';
    const parent = await index(
      task ? 'SELECT id,stage FROM projects WHERE deleted_at IS NULL' : 'SELECT id,stage FROM deals',
      'id',
    );
    for (const rec of records)
      rec.metrics[task ? 'projectStage' : 'dealStage'] = parent(task ? rec.project_id : rec.deal_id)[0]?.stage ?? null;
  }
  for (const rec of records) {
    if (['task', 'tenancy', 'compliance'].includes(type))
      rec.metrics.daysLeft = days(rec.due_on || rec.fixed_term_end || rec.next_due);
    for (const rule of rules) {
      if (rule.record_type !== type) continue;
      if (rule.kind === 'formula') rec.metrics[rule.id] = calculate(rule.spec, rec);
      if (rule.kind === 'score') {
        const result = scoreRecord(rule.spec, rec);
        rec.metrics[rule.id] = result.value;
        rec.reasons[rule.id] = result.reasons;
      }
    }
  }
  return byId;
}
