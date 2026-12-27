// Shared with the owner-only rules editor. Values are computed, never written back to the books.
import { ENROL_FIELDS, evaluateEnrolment, getFieldValue } from './recipeEnrolment.js';

export const derived = {
  property: {
    capital: 'Entity cash after reserves and commitments (£)',
    repairs: 'Repairs booked this year (£)',
    valuation: 'Latest valuation (£)',
    debt: 'Loan balances (£)',
    equity: 'Equity (£)',
    ltv: 'Loan to value (%)',
    renewalDays: 'Days to next fixed rate end',
    rate: 'Next expiring rate (%)',
    insuranceDays: 'Days to insurance renewal',
    monthlyNet: 'This month’s net income before capital (£)',
    overdue: 'Overdue compliance items',
    openRepairs: 'Open repair tasks',
    agentScore: 'Letting agent score',
    refinance: 'Equity share (%)',
  },
  deal: {
    dealScore: 'Deal score',
    grossYield: 'Gross yield (%)',
    viewingCount: 'Booked viewings',
    discount: 'Asking to purchase discount (%)',
    daysOpen: 'Days on file',
  },
  contact: {
    agentScore: 'Letting agent score',
    assigned: 'Assigned tasks',
    onTime: 'Dated tasks finished on time (%)',
    managed: 'Properties managed',
  },
  project: {
    budget: 'Works budget (£)',
    spent: 'Spent (£)',
    variance: 'Budget remaining (£)',
    outstanding: 'Open tasks',
    overdue: 'Overdue tasks',
    progress: 'Completed tasks (%)',
  },
  task: { daysLeft: 'Days to due date', projectStage: 'Project stage' },
  tenancy: { daysLeft: 'Days to term end' },
  compliance: { daysLeft: 'Days to renewal' },
  viewing: { dealStage: 'Deal stage' },
  company: { contacts: 'Linked contacts' },
};
export function fieldsFor(type, rules = []) {
  return [
    ...(ENROL_FIELDS[type] || []),
    ...(type === 'deal'
      ? [
          { key: 'data.askingPrice', label: 'Asking price' },
          { key: 'data.rent', label: 'Monthly rent' },
        ]
      : []),
    ...Object.entries(derived[type] || {}).map(([key, label]) => ({ key: 'metrics.' + key, label })),
    ...rules
      .filter((r) => r.record_type === type && ['score', 'formula'].includes(r.kind))
      .map((r) => ({ key: 'metrics.' + r.id, label: r.name })),
  ];
}
export const numeric = (v) => (v == null || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const round = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
export function calculate(spec, record) {
  const a = numeric(getFieldValue(record, spec.left)),
    b = numeric(getFieldValue(record, spec.right));
  if (a == null || b == null) return null;
  switch (spec.operator) {
    case '+':
      return round(a + b);
    case '-':
      return round(a - b);
    case '*':
      return round(a * b);
    case '/':
      return b ? round(a / b) : null;
    case '%':
      return b ? round((100 * a) / b) : null;
    default:
      return null;
  }
}
export function scoreRecord(spec, record) {
  let total = 0,
    earned = 0;
  const reasons = spec.conditions.map((c) => {
    const actual = getFieldValue(record, c.field);
    const known = (actual != null && actual !== '') || ['is_unknown', 'is_known'].includes(c.op);
    const hit = known && evaluateEnrolment({ conditions: [c] }, { record }).matched;
    if (known) total += c.weight;
    if (hit) earned += c.weight;
    return { ...c, actual, earned: known ? (hit ? c.weight : 0) : null };
  });
  return { value: total ? round((100 * earned) / total) : null, reasons };
}
export const belongs = (spec, record) => evaluateEnrolment(spec, { record }).matched;
export const changes = (previous, next) => {
  const was = new Set(previous),
    now = new Set(next);
  return { enter: next.filter((id) => !was.has(id)), leave: previous.filter((id) => !now.has(id)) };
};
export function withinHours(date, { start, end }) {
  const local = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (name) => local.find((x) => x.type === name).value;
  return !['Sat', 'Sun'].includes(part('weekday')) && +part('hour') >= start && +part('hour') < end;
}

const PAGE = { viewing: 'viewings', task: 'tasks' };
/** Where a record opens. Tenancies and certificates live on their property, tasks on their project. */
export function recordHref(type, row) {
  const id = encodeURIComponent(row.id);
  if (type === 'task' && row.project_id) return `#/tasks/${encodeURIComponent(row.project_id)}/${id}`;
  if (type === 'tenancy' || type === 'compliance') return row.property_id ? `#/property/${encodeURIComponent(row.property_id)}` : '#/portfolio';
  return `#/${PAGE[type] || type}/${id}`;
}
