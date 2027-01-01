// What can start a recipe by itself, what a recipe can wait for, and which details a step may change.
// Shared by the server's checks and the recipe builder, so the two always offer the same things.

/** `record` is the kind of record the recipe then runs on. `amount` and `stage` say which extra filter makes sense. */
export const RECIPE_EVENT_TYPES = [
  { key:'connector.received', label: 'Another app sends something', hint: 'For a connected app, such as n8n. The recipe shows its address once it is saved.' },
  { key: 'rent.shortfall', record: 'tenancy', label: 'Rent partly paid after grace period' },
  { key: 'rent.review', record: 'tenancy', label: 'Rent review anniversary' },
  { key: 'promise.escalate', record: 'property', label: 'Agent promise still overdue' },
  { key: 'promise.due', record: 'property', label: 'Agent promise needs checking' },
  { key: 'rent.overdue', record: 'tenancy', label: 'Rent not received', hint: 'After the grace period, when this tenancy still shows arrears.' },
  { key: 'maintenance.created', record: 'project', label: 'Repair reported' },
  { key: 'quote.received', record: 'project', label: 'Quote received for a repair', amount: true },
  { key: 'invoice.received', record: 'email', label: 'Invoice received', amount: true, hint: 'When an invoice in an email is saved.' },
  { key: 'tenancy.ending', record: 'tenancy', label: 'Tenant is leaving', hint: 'When an end date is put on a tenancy that has not ended yet.' },
  { key: 'property.empty', record: 'property', label: 'Property becomes empty', hint: 'The day after the last tenancy ends, with no other to follow.' },
  { key: 'compliance.expiring', record: 'compliance', label: 'Certificate expiring or missing' },
  { key: 'certificate.received', record: 'compliance', label: 'Certificate received', hint: 'When a certificate from Scans or an email is filed.' },
  { key: 'statement.received', record: 'contact', label: 'Agent statement received' },
  { key: 'email.received', record: 'email', label: 'Email received' },
  { key: 'call.completed', record: 'call', label: 'Call finished' },
  { key: 'deal.stage_changed', record: 'deal', label: 'Deal stage changed', stage: true },
  { key: 'freeagent.unmatched', label: 'New bank line with no match in FreeAgent', amount: true, hint: 'After matching, for newly imported lines still unexplained. The minimum uses the absolute amount.' },
  { key: 'deal.stage_progressed', record: 'deal', label: 'Deal moves forward a stage', stage: true, hint: 'Only when a deal moves forward to a later stage (not backwards or to Dropped).' },
  { key: 'record.created', label: 'Something new is added', recordScoped: true, hint: 'A new contact, deal, property, task or other record that fits your rules.' },
  { key: 'record.updated', label: 'A detail is changed', recordScoped: true, hint: 'When a contact, deal or other record changes and fits your rules.' },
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
const num = (key, label) => ({ key, label, type: 'number' });
const bool = (key, label) => ({ key, label, type: 'boolean' });
const tags = (key, label) => ({ key, label, type: 'tags' });
const pick = (key, label, options) => ({ key, label, type: 'select', options });
/** The only details an "Update the record" step can change. Money, owners and certificate dates are left out. */
export const CHANGEABLE = {
  contact: [pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']),
    text('kind', 'Kind'),
    text('company', 'Company'),
    pick('preferred_channel', 'Preferred channel', ['email', 'sms', 'call']),
    num('follow_up_days', 'Follow-up days'),
    date('next_follow_up_on', 'Next follow-up'),
    tags('tags', 'Tags'),
    tags('trades', 'Trades'),
    bool('core_team', 'Core team'),
    text('notes', 'Notes'),
  ],
  company: [pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']),
    text('kind', 'Kind'),
    text('website', 'Website'),
    text('email', 'Email'),
    text('phone', 'Phone'),
    text('address', 'Address'),
    tags('tags', 'Tags'),
    text('notes', 'Notes'),
  ],
  property: [pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']),
    text('status', 'Status'),
    text('strategy', 'Strategy'),
    text('furnishing', 'Furnishing'),
    text('parking', 'Parking'),
    text('outside_space', 'Outside space'),
    text('council_tax_band', 'Council tax band'),
    text('calendar_target', 'Calendar target'),
  ],
  deal: [pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']), text('stage', 'Stage')],
  project: [pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']), text('stage', 'Stage'), text('name', 'Name')],
  task: [
    pick('work_state', 'Status', ['todo', 'active', 'waiting']),
    pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']),
    text('stage', 'Stage'),
    date('due_on', 'Due date'),
    tags('tags', 'Tags'),
    text('description', 'Description'),
  ],
  tenancy: [pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']),
    pick('status', 'Status', ['upcoming', 'current', 'periodic', 'ended']),
    date('fixed_term_end', 'Fixed term end'),
    date('ended_on', 'End date'),
    text('notes', 'Notes'),
  ],
  viewing: [pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']),
    text('status', 'Status'),
    text('event_type', 'Event type'),
    text('notes', 'Notes'),
  ],
  compliance: [pick('priority', 'Priority', ['urgent', 'high', 'normal', 'low']),
    text('status', 'Status'),
    text('notes', 'Notes'),
  ],
};

// Only single, explicit associations. The server resolves these links again before each write.
export const RECORD_RELATIONS = {
  property:{contact:'letting_agent_id'},
  deal:{property:'property_id'},
  contact:{company:'company_id'},
  viewing:{deal:'deal_id',contact:'contact_id',property:'property_id',company:'company_id'},
  task:{project:'project_id',contact:'owner_contact_id'},
  project:{property:'property_id',deal:'deal_id'},
  compliance:{property:'property_id'},
  tenancy:{property:'property_id',contact:'agent_contact_id'},
};

// A column supplies the deal. Scheduled and event-driven recipes keep their own enrolment rules.
export function stageRecipe(recipe) {
  return !recipe.is_example && !recipe.agent_key_id && !recipe.is_one_shot && !recipe.attached_record_id
    && (!recipe.attached_record_type || recipe.attached_record_type === 'deal')
    && recipe.trigger?.kind === 'manual' && !recipe.trigger.triggers?.length
    && !(recipe.inputs || []).some((q) => q.required && !q.default);
}

// Opportunity batches have no deal record until an owner promotes a listing.
export function searchRecipe(recipe) {
  return stageRecipe(recipe) && !recipe.attached_record_type && !recipe.restrict_enrolment;
}
