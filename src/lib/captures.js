// Scans: the kinds of document and the facts each one holds. Used by the reader on the server and
// the form on screen, so both ask for the same things.
import { ukToday } from './ukDate.js';
const date = (key, label) => ({ key, label, type: 'date' });
const number = (key, label) => ({ key, label, type: 'number' });
const text = (key, label) => ({ key, label, type: 'text' });
const select = (key, label, options) => ({ key, label, type: 'select', options: options.map(([value, l]) => ({ value, label: l })) });

export const KINDS = {
  certificate: { label: 'Certificate or safety check', hint: 'gas, electrical, energy, fire, legionella, licence' },
  insurance: { label: 'Insurance policy', hint: 'schedule or renewal' },
  mortgage: { label: 'Mortgage letter', hint: 'offer, statement, rate change' },
  tenancy: { label: 'Tenancy agreement', hint: 'agreement or renewal' },
  valuation: { label: 'Valuation', hint: 'surveyor, lender or agent valuation of the property' },
  meter: { label: 'Meter reading', hint: 'photo of a gas, electricity or water meter' },
  invoice: { label: 'Bill or receipt', hint: 'invoice, receipt, quote or tax bill' },
  letter: { label: 'Letter', hint: 'council, HMRC, managing agent, solicitor, legal notice' },
  other: { label: 'Something else', hint: 'anything that fits none of these' },
};

export const KIND_FIELDS = {
  certificate: [date('issued_on', 'Issued'), date('expires_on', 'Runs out')],
  insurance: [text('insurer', 'Insurer'), text('policy_number', 'Policy number'), date('renews_on', 'Renews on'), number('premium', 'Annual premium (£)'), number('sum_insured', 'Buildings sum insured (£)')],
  mortgage: [text('lender', 'Lender'), text('product', 'Product'), number('balance', 'Balance (£)'), number('rate', 'Rate (%)'), date('fixed_until', 'Fixed until'), date('term_end', 'Term ends'), number('monthly_payment', 'Monthly payment (£)')],
  tenancy: [{ key: 'tenants', label: 'Tenants', type: 'list' }, date('start_on', 'Started'), date('fixed_term_end', 'Fixed term ends'), number('rent', 'Rent (£)'),
    select('rent_frequency', 'Rent is paid', [['monthly', 'Monthly'], ['weekly', 'Weekly'], ['four_weekly', 'Every 4 weeks'], ['quarterly', 'Quarterly'], ['annual', 'Yearly']]),
    number('deposit', 'Deposit (£)'), text('deposit_scheme', 'Deposit scheme')],
  valuation: [number('amount', 'Value (£)'), date('valued_on', 'Valued on'), select('source', 'Valued by', [['surveyor', 'Surveyor'], ['lender', 'Lender'], ['agent', 'Agent'], ['estimate', 'Estimate']])],
  meter: [select('meter', 'Meter', [['gas', 'Gas'], ['electricity', 'Electricity'], ['water', 'Water']]), number('reading', 'Reading'), date('read_on', 'Read on'), text('serial', 'Serial number')],
  invoice: [text('supplier', 'From'), text('reference', 'Reference'), date('dated_on', 'Dated'), date('due_on', 'Pay by'), number('total', 'Total (£)')],
  letter: [text('from', 'From'), date('dated_on', 'Dated'), date('deadline', 'Reply or act by')],
  other: [],
};

const NAMES = Object.fromEntries(Object.values(KIND_FIELDS).flat().map((f) => [f.key, f.label]));
export const changeLabel = (field) => ({ last_done: 'Last done', next_due: 'Next due', status: 'Status', rule_key: 'Check', entity_id: 'Owner', text: 'Property log' }[field] || NAMES[field] || field);

/** The date worth a reminder: a deadline, a payment date, or the first action that has one. */
export function reminderFor(reading, daysBefore = 7, on = ukToday()) {
  const f = reading?.fields || {};
  const action = (reading?.actions || []).find((a) => a.due_on >= on) || reading?.actions?.[0];
  const due = f.deadline || f.due_on || action?.due_on;
  const text = action?.text || (f.due_on ? `Pay ${f.supplier || 'bill'}` : f.deadline ? `Reply to ${f.from || 'letter'}` : '');
  if (!text) return null;
  const early = due ? new Date(Date.parse(`${due}T00:00:00Z`) - daysBefore * 86400000).toISOString().slice(0, 10) : '';
  return { text, on: early && early > on ? early : due && due >= on ? due : '', due: due || null };
}
