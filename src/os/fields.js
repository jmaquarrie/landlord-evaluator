// Field lists for the generic record forms (records.jsx). Labels are plain English.
const money = (v) => (v === null || v === undefined || v === '' ? '—' : `${Number(v) < 0 ? '−' : ''}£${Math.abs(Number(v)).toLocaleString('en-GB', { minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2, maximumFractionDigits: 2 })}`);
export { money };

export const LOAN_FIELDS = [
  { key: 'lender', label: 'Lender', required: true },
  { key: 'product', label: 'Product' },
  { key: 'balance', label: 'Balance (£)', type: 'money' },
  { key: 'rate', label: 'Interest rate (%)', type: 'percent' },
  { key: 'rate_type', label: 'Rate type', type: 'select', options: [{ value: '', label: '—' }, { value: 'fixed', label: 'Fixed' }, { value: 'tracker', label: 'Tracker' }, { value: 'variable', label: 'Variable' }, { value: 'bridging', label: 'Bridging' }] },
  { key: 'fixed_until', label: 'Fixed until', type: 'date', hint: 'Alerts at 6, 4 and 2 months before' },
  { key: 'revert_rate', label: 'Rate after the fix ends (%)', type: 'percent', hint: 'Used by the cashflow forecast' },
  { key: 'repayment_type', label: 'Repayment', type: 'select', options: [{ value: 'interest_only', label: 'Interest only' }, { value: 'repayment', label: 'Capital and interest' }] },
  { key: 'monthly_payment', label: 'Monthly payment (£)', type: 'money', hint: 'Optional: worked out if blank' },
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


export const RENT_FREQUENCIES = [
  { value: 'monthly', label: 'Monthly' }, { value: 'weekly', label: 'Weekly' }, { value: 'four_weekly', label: 'Every 4 weeks' },
  { value: 'quarterly', label: 'Quarterly' }, { value: 'annual', label: 'Yearly' },
];
const PER_MONTH = { weekly: 52 / 12, four_weekly: 13 / 12, monthly: 1, quarterly: 1 / 3, annual: 1 / 12 };
/** Rent as a monthly amount (same maths as server/src/domain/tenancies.js). */
export const monthlyRent = (t) => (t?.rent == null ? null : Math.round(Number(t.rent) * (PER_MONTH[t.rent_frequency] ?? 1) * 100) / 100);

/** { property id: rent a month } from the tenancies running on `day`. Same rule as liveOn in server/src/domain/tenancies.js. */
export function rentByProperty(tenancies, day) {
  const out = {};
  for (const t of tenancies) {
    if (t.status === 'ended' || (t.start_on ? t.start_on > day : t.status === 'upcoming') || (t.ended_on && t.ended_on < day)) continue;
    const rent = monthlyRent(t);
    if (rent != null) out[t.property_id] = (out[t.property_id] || 0) + rent;
  }
  return out;
}

export function tenancyFields(schemes = [], agents = []) {
  return [
    { key: 'tenants', label: 'Tenants', type: 'list', hint: 'Names, separated by commas' },
    { key: 'status', label: 'Status', type: 'select', options: [{ value: 'current', label: 'Current (fixed term)' }, { value: 'periodic', label: 'Periodic (rolling)' }, { value: 'upcoming', label: 'Starting soon' }, { value: 'ended', label: 'Ended' }] },
    { key: 'start_on', label: 'Started', type: 'date' },
    { key: 'fixed_term_end', label: 'Fixed term ends', type: 'date', hint: 'Ignored in England since 1 May 2026: tenancies now roll on. Elsewhere, Today reminds you' },
    { key: 'ended_on', label: 'Ended on', type: 'date' },
    { key: 'rent', label: 'Rent (£)', type: 'money' },
    { key: 'rent_frequency', label: 'Rent is paid', type: 'select', options: RENT_FREQUENCIES },
    { key: 'rent_due_day', label: 'Rent due on day', type: 'number' },
    { key: 'deposit', label: 'Deposit (£)', type: 'money' },
    { key: 'deposit_scheme', label: 'Deposit scheme', type: 'select', options: [{ value: '', label: '—' }, ...schemes.map((x) => ({ value: x, label: x }))] },
    { key: 'deposit_ref', label: 'Deposit reference' },
    { key: 'deposit_protected_on', label: 'Deposit protected on', type: 'date', hint: 'Must be within 30 days of receiving it (England and Wales)' },
    { key: 'prescribed_info_on', label: 'Prescribed information given on', type: 'date' },
    { key: 'how_to_rent_on', label: 'How to Rent guide given on', type: 'date' },
    { key: 'terms_given_on', label: 'Rental terms or information sheet given on', type: 'date', hint: 'England: see Portfolio › Rental rules' },
    { key: 'agent_contact_id', label: 'Letting agent', type: 'select', options: [{ value: '', label: '—' }, ...agents.map((c) => ({ value: c.id, label: c.name }))] },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ];
}

/** What a home is like, on the property Overview and in Edit (F-382). */
export const HOME_FIELDS = [
  { key: 'property_type', label: 'Type', type: 'select', options: ['', 'Terraced', 'End of terrace', 'Semi-detached', 'Detached', 'Flat', 'Maisonette', 'Bungalow', 'Commercial', 'Other'] },
  { key: 'beds', label: 'Bedrooms', type: 'whole', hint: 'Used to compare the rent with homes nearby' },
  { key: 'bathrooms', label: 'Bathrooms', type: 'whole' },
  { key: 'receptions', label: 'Living rooms', type: 'whole' },
  { key: 'floor_area', label: 'Floor area (m²)', type: 'number' },
  { key: 'furnishing', label: 'Furnishing', type: 'select', options: ['', 'Unfurnished', 'Part furnished', 'Furnished'] },
  { key: 'parking', label: 'Parking', type: 'text' },
  { key: 'outside_space', label: 'Outside space', type: 'text' },
  { key: 'council_tax_band', label: 'Council tax band', type: 'select', options: ['', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] },
];

export const SERVICE_CHARGE_KINDS = [
  { value: 'service_charge', label: 'Service charge' }, { value: 'ground_rent', label: 'Ground rent' }, { value: 'reserve_fund', label: 'Reserve fund' },
  { value: 'major_works', label: 'Major works' }, { value: 'other', label: 'Other' },
];
export const SERVICE_CHARGE_FIELDS = [
  { key: 'charged_by', label: 'Charged by', required: true, hint: 'The managing agent or freeholder' },
  { key: 'amount', label: 'Amount (£)', type: 'money', required: true },
  { key: 'kind', label: 'Type', type: 'select', options: SERVICE_CHARGE_KINDS },
  { key: 'reference', label: 'Reference' },
  { key: 'period_from', label: 'Period from', type: 'date' },
  { key: 'period_to', label: 'Period to', type: 'date' },
  { key: 'due_on', label: 'Due', type: 'date' },
  { key: 'paid_on', label: 'Paid on', type: 'date' },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];
