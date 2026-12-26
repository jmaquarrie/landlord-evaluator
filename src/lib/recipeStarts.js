// What can start a recipe by itself, what a recipe can wait for, and which details a step may change.
// Shared by the server's checks and the recipe builder, so the two always offer the same things.

/** `record` is the kind of record the recipe then runs on. `amount` and `stage` say which extra filter makes sense. */
export const RECIPE_EVENT_TYPES = [
  { key: 'rent.overdue', record: 'tenancy', label: 'Rent not received', hint: 'Five days after the rent day, when no rent for the property is in your books this month.' },
  { key: 'maintenance.created', record: 'project', label: 'Repair reported' },
  { key: 'quote.received', record: 'project', label: 'Quote received for a repair', amount: true },
  { key: 'invoice.received', record: 'email', label: 'Invoice received', amount: true, hint: 'When an invoice in an email is saved.' },
  { key: 'tenancy.ending', record: 'tenancy', label: 'Tenant is leaving', hint: 'When an end date is put on a tenancy that has not ended yet.' },
  { key: 'property.empty', record: 'property', label: 'Property becomes empty', hint: 'The day after the last tenancy ends, with no other to follow.' },
  { key: 'compliance.expiring', record: 'compliance', label: 'Certificate expiring or missing' },
  { key: 'certificate.received', record: 'compliance', label: 'Certificate received', hint: 'When a certificate from Scans or an email is filed.' },
  { key: 'statement.received', record: 'contact', label: 'Agent statement received' },
  { key: 'email.received', record: 'email', label: 'Email received' },
  { key: 'call.completed', record: 'call', label: 'Call completed' },
  { key: 'deal.stage_changed', record: 'deal', label: 'Deal stage changed', stage: true },
  { key: 'freeagent.unmatched', label: 'New unmatched FreeAgent bank line', amount: true, hint: 'After matching, for newly imported lines still unexplained. The minimum uses the absolute amount.' },
  { key: 'scan.created', label: 'Scan added' },
  { key: 'scan.filed', label: 'Scan filed' },
];
export const eventType = (key) => RECIPE_EVENT_TYPES.find((e) => e.key === key);

/** Results a wait step can look for in your own records, rather than a reply. */
export const RESULT_WAITS = [
  { key: 'result.certificate', label: 'A new certificate is filed' },
  { key: 'result.rent', label: 'The rent is in your books' },
];
export const isResultWait = (kind) => RESULT_WAITS.some((w) => w.key === kind);

const text = (key, label) => ({ key, label, type: 'text' });
const date = (key, label) => ({ key, label, type: 'date' });
const pick = (key, label, options) => ({ key, label, type: 'select', options });
/** The only details an "Update the record" step can change. Money, owners and certificate dates are left out. */
export const CHANGEABLE = {
  contact: [date('next_follow_up_on', 'Next follow-up'), text('notes', 'Notes')],
  property: [text('status', 'Status')],
  deal: [text('stage', 'Stage')],
  project: [text('stage', 'Stage')],
  task: [pick('work_state', 'Status', ['todo', 'active', 'waiting']), pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']), date('due_on', 'Due date'), text('description', 'Description')],
  tenancy: [pick('status', 'Status', ['upcoming', 'current', 'periodic', 'ended']), date('ended_on', 'End date'), text('notes', 'Notes')],
};
