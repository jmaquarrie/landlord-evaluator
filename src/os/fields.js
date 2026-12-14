// Field lists for the generic record forms (records.jsx). Labels are plain English.
const money = (v) => (v === null || v === undefined || v === '' ? '—' : `£${Number(v).toLocaleString('en-GB', { maximumFractionDigits: 2 })}`);
export { money };

export const LOAN_FIELDS = [
  { key: 'lender', label: 'Lender', required: true },
  { key: 'product', label: 'Product' },
  { key: 'balance', label: 'Balance (£)', type: 'money' },
  { key: 'rate', label: 'Interest rate (%)', type: 'percent' },
  { key: 'rate_type', label: 'Rate type', type: 'select', options: [{ value: '', label: '—' }, { value: 'fixed', label: 'Fixed' }, { value: 'tracker', label: 'Tracker' }, { value: 'variable', label: 'Variable' }, { value: 'bridging', label: 'Bridging' }] },
  { key: 'fixed_until', label: 'Fixed until', type: 'date', hint: 'Alerts at 6, 4 and 2 months before' },
  { key: 'term_end', label: 'Term ends', type: 'date' },
  { key: 'erc', label: 'Early repayment charges', hint: 'e.g. 3% to Mar 2027, then 2%' },
  { key: 'personal_guarantee_by', label: 'Personally guaranteed by', type: 'list' },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];

export const INSURANCE_FIELDS = [
  { key: 'insurer', label: 'Insurer', required: true },
  { key: 'policy_number', label: 'Policy number' },
  { key: 'renews_on', label: 'Renews on', type: 'date' },
  { key: 'premium', label: 'Annual premium (£)', type: 'money' },
  { key: 'sum_insured', label: 'Buildings sum insured (£)', type: 'money' },
  { key: 'rebuild_cost', label: 'Rebuild cost estimate (£)', type: 'money', hint: 'Flagged if higher than the sum insured' },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];

export function complianceFields(rules) {
  return [
    { key: 'rule_key', label: 'Check', type: 'select', required: true, options: [{ value: '', label: 'Choose…' }, ...rules.map((r) => ({ value: r.key, label: r.label }))] },
    { key: 'last_done', label: 'Last done', type: 'date', hint: 'The next due date is worked out from the rule' },
    { key: 'next_due', label: 'Next due', type: 'date', hint: 'Leave blank to calculate' },
    { key: 'status', label: 'Status', type: 'select', options: [{ value: 'ok', label: 'OK' }, { value: 'requested', label: 'Requested from agent' }, { value: 'missing', label: 'Missing' }, { value: 'not_needed', label: 'Not needed' }] },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ];
}

export function ledgerFields(categories) {
  return [
    { key: 'date', label: 'Date', type: 'date', required: true },
    { key: 'amount', label: 'Amount (£)', type: 'money', required: true, hint: 'Money in is positive, money out negative' },
    { key: 'category', label: 'Category', type: 'select', required: true, options: [{ value: '', label: 'Choose…' }, ...categories.map((c) => ({ value: c, label: c }))] },
    { key: 'capital_or_revenue', label: 'Capital or revenue', type: 'select', options: [{ value: '', label: 'Not set' }, { value: 'revenue', label: 'Revenue (running cost)' }, { value: 'capital', label: 'Capital (improvement, adds to base cost)' }] },
    { key: 'description', label: 'Description' },
    { key: 'source', label: 'Source', hint: 'e.g. agent statement Nov 2026, FreeAgent' },
  ];
}
