// What can be changed on a report without opening Finance or the report builder (F-455).
// Saved as preferences.todayCards.filters: { [report id]: { period?, entity?, months? } }.
import { wholeReport } from './todayCards.js';

const BY_PERIOD = ['finance:figures', 'finance:months', 'finance:properties', 'finance:costs', 'finance:vacancies', 'finance:balance-sheet', 'finance:pnl'];

/** 'period': any accounting period. 'year': a tax year. 'months': how many months. null: owner only. */
export function dateChoice(id) {
  if (BY_PERIOD.includes(wholeReport(id))) return 'period';
  if (id === 'dashboard:freeagent') return 'year';
  return ['finance:cashflow', 'dashboard:cashflow', 'dashboard:deals'].includes(id) ? 'months' : null;
}

export const MONTH_CHOICES = [3, 6, 12, 24, 36, 60];

/** Only what is set and fits the report; null when nothing is. */
export function cleanFilter(id, { period, entity, months, netAxis } = {}) {
  const kind = dateChoice(id);
  const out = {
    ...(['finance:months', 'dashboard:cashflow'].includes(id) && ['line', 'bar', 'cumulative'].includes(netAxis) ? { netAxis } : {}),
    ...(period && (kind === 'period' || (kind === 'year' && /^\d{4}$/.test(period))) ? { period } : {}),
    ...(months && kind === 'months' ? { months: Number(months) } : {}),
    ...(entity ? { entity } : {}),
  };
  return Object.keys(out).length ? out : null;
}

/** The "only where" lines of a custom report after one is added or changed. `operators` comes with the builder's schema. A new field starts its line again. */
const firstRule = (operators, field) => (operators?.[field?.type] || operators?.text || [{ id: 'eq' }])[0].id;
export function addRule(filters = [], { fields = [], operators, field: key }) {
  const field = fields.find((f) => (key ? f.key === key : f.key !== 'id'));
  return [...filters, { field: field?.key || key || 'id', op: firstRule(operators, field), value: '', valueTo: '' }];
}
export function changeRule(filters = [], i, patch, { fields = [], operators }) {
  const moved = patch.field && patch.field !== filters[i].field;
  const fresh = moved ? { op: firstRule(operators, fields.find((f) => f.key === patch.field)), value: '', valueTo: '' } : {};
  return filters.map((f, n) => (n === i ? { ...f, ...patch, ...fresh } : f));
}

/** Work with unrounded figures in the same chronological order as the bars. */
export function netSeries(rows, incoming, outgoing, mode) {
  if (!mode) return rows;
  let total = 0;
  return rows.map((row) => {
    const net = Number(row[incoming] || 0) - Number(row[outgoing] || 0);
    total += net;
    return { ...row, netAxis: mode === 'cumulative' ? total : net };
  });
}
