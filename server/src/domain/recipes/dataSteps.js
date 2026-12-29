import { setting } from '../settings.js';
import { isOpenDeal } from '../../../../src/lib/dealRetention.js';
import { badRequest } from '../errors.js';
import { calendarDay } from '../../../../src/lib/calendar.js';
import { ENROL_RECORD_BY_KEY, getFieldValue } from '../../../../src/lib/recipeEnrolment.js';
import { belongs, numeric, calculate } from '../../../../src/lib/dataAutomation.js';
import { dataProblem } from '../../../../src/lib/workflowSteps.js';
import { profiles } from '../dataProfiles.js';
import { rulesOf } from '../dataRules.js';
import { recordActivity } from '../activity.js';
import { agentScorecard } from '../scorecard.js';
import { agentWatch } from '../agentWatch.js';
import { forecastFor } from '../cashflow.js';
import { capitalPlan } from '../lending.js';
import { booksReport } from '../books.js';
import { booksWhere } from '../freeagentMirror.js';

const fail = (message) => {
  throw Object.assign(badRequest(message), { noRetry: true });
};
const format = (v) => (typeof v === 'string' ? v : (JSON.stringify(v) ?? ''));
const array = (v) => (Array.isArray(v) ? v : fail('Select an array of items from an earlier step.'));
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : fail('Select an object from an earlier step.'));
const pick = (row, key) => (key ? getFieldValue(row, key) : row);
const valueOf = (v) => numeric(v) ?? fail('Supply a number for this calculation.');
function orderRoute(rows) {
  const rest = array(rows).slice();
  if (!rest.length || rest.length > 25 || rest.some((r) => numeric(r.latitude) == null || numeric(r.longitude) == null))
    fail('Choose 1–25 stops with coordinates.');
  const result = [rest.shift()];
  while (rest.length) {
    const p = result.at(-1),
      distance = (r) =>
        Math.hypot((p.longitude - r.longitude) * Math.cos((p.latitude * Math.PI) / 180), p.latitude - r.latitude);
    rest.sort((a, b) => distance(a) - distance(b));
    result.push(rest.shift());
  }
  return result;
}
export function processValue({ operation, value, other, method, field, title, numericOnly }) {
  switch (operation) {
    case 'store':
      return value;
    case 'calculate':
      return (
        calculate({ left: 'a', right: 'b', operator: method }, { a: value, b: other }) ??
        fail('Check the numbers, operation and divisor.')
      );
    case 'compare':
      if (numericOnly && (numeric(value) == null || numeric(other) == null)) fail('Enter two numbers.');
      return {
        equal: format(value) === format(other),
        difference:
          numeric(value) != null && numeric(other) != null
            ? calculate({ left: 'a', right: 'b', operator: '-' }, { a: value, b: other })
            : null,
      };
    case 'merge':
      return { ...object(value), ...object(other) };
    case 'transform': {
      const s = format(value).trim();
      return method === 'upper' ? s.toUpperCase() : method === 'lower' ? s.toLowerCase() : s.replace(/\s+/g, ' ');
    }
    case 'aggregate': {
      const rows = array(value);
      if (method === 'count') return rows.length;
      if (!rows.length) fail('There are no rows to total.');
      const values = rows.map((r) => valueOf(pick(r, field)));
      const sum = values.reduce((n, v) => n + v, 0);
      if (!['average', 'sum', 'min', 'max'].includes(method)) fail('Choose an aggregation.');
      return method === 'average'
        ? sum / rows.length
        : method === 'min'
          ? Math.min(...values)
          : method === 'max'
            ? Math.max(...values)
            : sum;
    }
    case 'duplicates': {
      const groups = new Map();
      for (const r of array(value)) {
        const key = String(pick(r, field) ?? '')
          .toLowerCase()
          .trim();
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
      }
      return [...groups.values()].filter((group) => group.length > 1);
    }
    case 'classify':
      return String(other || '')
        .split(',')
        .map((x) => x.trim())
        .filter((x) => x && format(value).toLowerCase().includes(x.toLowerCase()));
    case 'route':
      return orderRoute(value);
    case 'document':
      return (
        '# ' +
        (title || 'Report') +
        '\n\n' +
        (value && typeof value === 'object'
          ? Object.entries(value)
              .map(([k, v]) => '- **' + k + '** ' + format(v))
              .join('\n')
          : format(value)) +
        '\n'
      );
    default:
      fail('Unknown operation.');
  }
}
async function coordinates(rows, fetchImpl) {
  // Fixed, read-only HTTPS adapter. Only normalised postcodes leave the server.
  const stops = rows.slice(0, 25);
  if (!stops.length) fail('No upcoming viewings.');
  return Promise.all(
    stops.map(async (row) => {
      const code = String(row.postcode || '')
        .replace(/\s/g, '')
        .toUpperCase();
      if (!/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(code)) fail('Every viewing needs a UK postcode.');
      const res = await fetchImpl('https://api.postcodes.io/postcodes/' + code, {
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) throw new Error('Postcode lookup failed.');
      const { result } = await res.json();
      return { ...row, latitude: result.latitude, longitude: result.longitude };
    }),
  );
}

async function readSource(key, { db, run, cfg, now, fetchImpl }) {
  const on = calendarDay(now),
    type = run.record_type,
    id = run.record_id,
    pid = run.property_id;
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  const record = run.context?.record || {};
  const entity = record.entity_id || null;
  if (
    !pid &&
    type &&
    ['repairs', 'jobs', 'certificates', 'loans', 'lines'].includes(key) &&
    !(type === 'project' && key === 'jobs')
  )
    fail('Link this record to a property first.');
  if (type && !id && ['prices', 'agents', 'history', 'inspection', 'message', 'documents'].includes(key))
    fail('Choose a record.');
  const visits = () =>
    rows(
      "SELECT id,title,postcode,scheduled_for FROM viewings WHERE event_type='viewing' AND status<>'cancelled' AND scheduled_for>=$1 AND scheduled_for<$1::timestamptz+interval '7 days' ORDER BY scheduled_for LIMIT 25",
      [now],
    );
  switch (key) {
    case 'history':
      return recordActivity(db, { type, id, limit: 15 });
    case 'metrics':
      if (run.context?.metrics) return run.context.metrics;
      if (!id || !Object.hasOwn(ENROL_RECORD_BY_KEY, type)) fail('Attach a supported record to read its metrics.');
      return (await profiles(db, type, await rulesOf(db), on, id)).get(id)?.metrics ?? fail('Record not found.');
    case 'records':
    case 'deals': {
      const target = key === 'deals' ? 'deal' : cfg.recordType;
      if (!Object.hasOwn(ENROL_RECORD_BY_KEY, target)) fail('Choose a record type.');
      const rules = await rulesOf(db);
      const list = cfg.listId && rules.find((r) => r.id === cfg.listId && r.kind === 'list' && r.record_type === target);
      if (cfg.listId && !list) fail('Select a matching smart list.');
      const records = await profiles(db, target, rules, on);
      const meta = key === 'deals' ? await setting(db, 'deal_stage_meta') : null;
      return [...records.values()]
        .filter((r) => (key === 'deals' ? isOpenDeal(r, meta) : !list || belongs(list.spec, r)))
        .slice(0, 100)
        .map((r) => ({
          id: r.id,
          label: r.label,
          stage: r.stage,
          status: r.status,
          entity: r.entity_id,
          metrics: r.metrics,
        }));
    }
    case 'prices':
      return rows(
        "SELECT deal_id,listing->>'address' AS address,price_history,first_seen_at,last_seen_at FROM deal_candidates WHERE ($1::text IS NULL OR deal_id=$1) ORDER BY last_seen_at DESC LIMIT 50",
        [type === 'deal' ? id : null],
      );
    case 'viewings':
      return visits();
    case 'locations':
      return coordinates(await visits(), fetchImpl);
    case 'inspection':
      if (type !== 'viewing') fail('Attach a viewing.');
      return (
        await rows(
          "SELECT v.title,v.notes,v.checklist,v.scheduled_for,d.data->'viewingBudget' AS budget,d.data->'rent' AS rent,d.data->'askingPrice' AS asking FROM viewings v LEFT JOIN deals d ON d.id=v.deal_id WHERE v.id=$1",
          [id],
        )
      )[0];
    case 'agents':
      return (await agentScorecard(db, { on })).agents.filter((a) => type !== 'contact' || a.contact_id === id).slice(0, 50);
    case 'questions':
      return agentWatch(db, { on });
    case 'jobs':
      return rows(
        'SELECT t.name,t.due_on,t.priority,p.name AS project,p.property_id FROM tasks t JOIN projects p ON p.id=t.project_id WHERE p.deleted_at IS NULL AND t.done_at IS NULL AND ($1::text IS NULL OR p.property_id=$1) AND ($2::text IS NULL OR p.id=$2) ORDER BY t.due_on LIMIT 80',
        [pid, type === 'project' ? id : null],
      );
    case 'repairs':
      return rows(
        "SELECT t.name,t.done_at,t.fix_notes,t.plan_location,p.name AS project FROM tasks t JOIN projects p ON p.id=t.project_id WHERE (t.plan_location IS NOT NULL OR p.data->>'type'='maintenance') AND ($1::text IS NULL OR p.property_id=$1) ORDER BY t.done_at DESC NULLS FIRST LIMIT 60",
        [pid],
      );
    case 'assets':
      if (!pid) fail('Choose a property.');
      return (
        await rows(
          'SELECT p.name,p.property_type,p.acquired_on,p.custom,plan.floors FROM properties p LEFT JOIN property_plans plan ON plan.property_id=p.id WHERE p.id=$1',
          [pid],
        )
      )[0];
    case 'certificates':
      return rows(
        'SELECT property_id,rule_key,last_done,next_due,status FROM compliance_items WHERE ($1::text IS NULL OR property_id=$1) ORDER BY next_due LIMIT 80',
        [pid],
      );
    case 'message':
      if (type !== 'email') fail('Choose an email.');
      return (await rows('SELECT subject,received_at,left(body_text,7000) AS body FROM emails WHERE id=$1', [id]))[0];
    case 'inbox':
      if (!id) fail('Attach a contact, property or email.');
      return rows(
        `SELECT subject,direction,received_at,left(body_text,800) AS body FROM emails
        WHERE ($1='contact' AND contact_id=$2) OR ($1='property' AND property_id=$2)
        OR ($1='email' AND (id=$2 OR (mailbox,thread_ref) IN (SELECT mailbox,thread_ref FROM emails WHERE id=$2 AND nullif(thread_ref,'') IS NOT NULL)))
        ORDER BY received_at DESC LIMIT 12`,
        [type, id],
      );
    case 'documents':
      if (!id) fail('Attach a record with indexed documents.');
      return rows(
        `SELECT id,filename,text_status,created_at,left(text_content,3500) AS text FROM attachments
        WHERE (record_type=$1 AND record_id=$2) OR ($1='property' AND record_type='project' AND record_id IN (SELECT id FROM projects WHERE property_id=$2))
        ORDER BY created_at DESC LIMIT 5`,
        [type, id],
      );
    case 'loans':
      return rows(
        'SELECT entity_id,property_id,lender,balance,rate,fixed_until,term_end FROM loans WHERE ($1::text IS NULL OR property_id=$1) ORDER BY fixed_until LIMIT 60',
        [pid],
      );
    case 'lines':
      return rows(
        `SELECT l.date,l.entity_id,l.property_id,l.amount,l.category,l.description FROM ledger_lines l WHERE ${booksWhere('l')} AND ($1::text IS NULL OR property_id=$1) AND date<=$2 ORDER BY date DESC LIMIT 100`,
        [pid, on],
      );
    case 'books': {
      const first = new Date(on.slice(0, 7) + '-01');
      first.setUTCMonth(first.getUTCMonth() - 1);
      const b = await booksReport(db, {
        entityIds: entity ? [entity] : undefined,
        from: first.toISOString().slice(0, 10),
        to: on,
      });
      return {
        months: b.months,
        properties: b.properties.slice(0, 50),
        unexplained: b.unexplained,
        categories: b.categories,
      };
    }
    case 'capital':
      return (await capitalPlan(db, { at: on, entityIds: entity ? [entity] : null })).entities;
    case 'stress': {
      if (!entity) fail('Attach a property with an owning entity.');
      const stress = { stressFixed: cfg.stressFixed === true };
      for (const k of ['rateRisePoints', 'voidMonthsPerProperty', 'rentDropPercent', 'bigRepairGbp'])
        if (cfg[k] != null && cfg[k] !== '') stress[k] = valueOf(cfg[k]);
      return forecastFor(db, entity, { from: on.slice(0, 7) + '-01', stress });
    }
    default:
      fail('Unknown data source.');
  }
}

export async function executeDataStep(db, { run, cfg, stepType, now, fetchImpl = fetch }) {
  const issue = dataProblem(stepType, cfg);
  if (issue) fail(issue);
  let value;
  if (stepType === 'data.process') value = processValue(cfg);
  else {
    const sources = [...new Set(cfg.sources)];
    const pairs = await Promise.all(
      sources.map(async (key) => [
        key,
        key === 'locations' && run.dry_run
          ? [{ postcode: 'Sample', latitude: 51, longitude: 0 }]
          : await readSource(key, { db, run, cfg, now, fetchImpl }),
      ]),
    );
    value = pairs.length === 1 ? pairs[0][1] : Object.fromEntries(pairs);
  }
  if (format(value).length > 80000) fail('Too much data. Narrow the list or split this step.');
  return { value, ...(Array.isArray(value) ? { items: value, count: value.length } : {}) };
}
