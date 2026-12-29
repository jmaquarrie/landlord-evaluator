// Examples are immutable source material. Browsing never creates a recipe or a run.
import { EXAMPLE_RECIPES } from './seeds.js';
import { createRecipe, listRecipes } from './engine.js';
import { notFound } from '../errors.js';
import { SOURCES } from '../../../../src/lib/workflowSteps.js';

const manual = { kind: 'manual' };
const every = (cron) => ({ kind: 'schedule', cron });
const event = (event, recordType, conditions) => ({
  kind: 'event',
  event,
  ...(recordType ? { recordType } : {}),
  ...(conditions ? { enrolment: { conditions } } : {}),
});
const weekly = every('0 8 * * 1'),
  daily = every('0 8 * * *'),
  monthly = every('0 9 1 * *');
const tool = (id, type, name, config, next) => ({ id, type, name, config, ...(next !== undefined ? { next } : {}) });
const data = (sources, extra = {}) =>
  tool('evidence', 'data.read', sources.map((k) => SOURCES[k]).join(' · '), { sources, ...extra });
const process = (operation, value, extra = {}) =>
  tool('result', 'data.process', extra.title || 'Prepare results', { operation, value, ...extra });
const notice = (title, message = '{{steps.review.output.summary}}') =>
  tool('today', 'notify', 'Show on Today', { where: 'today', title, message });
const input = (label, key = 'evidence', type = 'textarea') => ({ key, label, type, required: true });
const wait = (days) => tool('wait' + days, 'wait.duration', 'Wait ' + days + ' days', { days });
const approve = (name, summary, next) =>
  tool(
    'approve',
    'approval.ask',
    name,
    { title: name, summary, expiresInHours: 48 },
    { onSuccess: next, onFailure: null, onExpired: null },
  );
const task = (name, description, dueInDays = 1) => tool('task', 'task.add', name, { name, description, dueInDays });
const result = '{{steps.review.output.summary}}';
const source = '{{steps.evidence.output.value}}';
const review = (prompt, id = 'review') =>
  tool(id, 'ai.decide', 'Review the evidence', {
    prompt:
      prompt +
      ' Use only the attached evidence. Flag missing information. Never claim an action was taken. Return JSON with a concise UK English summary, evidence and suggested next action.',
    schema: { summary: 'string', evidence: 'array', nextAction: 'string' },
    requireResult: true,
  });
const built = [];
function add(
  group,
  slug,
  name,
  description,
  target,
  steps,
  { trigger = manual, inputs = [], setup = '', tags = [], limits = {} } = {},
) {
  built.push({
    group,
    slug,
    name,
    description,
    target,
    steps,
    trigger,
    inputs,
    setup,
    tags: [group, ...tags],
    limits: { ...limits, mayCommit: false },
  });
}
function analyse(group, slug, name, target, sources, prompt, options = {}) {
  const steps = [...(sources.length ? [data(sources, options.read)] : []), review(prompt)];
  if (options.task) {
    if (target === 'email')
      steps.push(
        tool('linked', 'branch', 'Is a property linked?', {
          rules: [{ when: 'record.property_id', goto: 'approve' }],
          else: 'today',
        }),
      );
    steps.push(approve('Create a follow-up task?', result, 'task'), task(options.task, result, options.due));
  }
  steps.push(notice(name));
  add(group, slug, name, prompt, target, steps, options);
}

const acquisition = 'Acquisitions';
analyse(
  acquisition,
  'motivated-seller',
  'Motivated seller signals',
  'deal',
  ['prices', 'metrics', 'history'],
  'Identify price cuts, relistings and failed sales. Distinguish documented signals from speculation about the seller.',
);
analyse(
  acquisition,
  'underwrite',
  'Underwrite a new deal',
  'deal',
  ['metrics', 'prices'],
  'Assess gross yield, rent, refurbishment and deal score against the purchase assumptions. Identify missing comparables and rank the next checks.',
  { trigger: event('record.created', 'deal') },
);
analyse(
  acquisition,
  'offer-strategy',
  'Offer negotiation assistant',
  'deal',
  ['metrics', 'prices', 'history'],
  'Compare previous offers and counteroffers with the supplied maximum. Draft an opening offer and a walk-away strategy.',
  { inputs: [input('Maximum offer in pounds', 'ceiling', 'number')] },
);
add(
  acquisition,
  'revisit-offer',
  'Revisit a rejected offer',
  'Review listing changes after 30, 60 and 90 days. Never contact a seller automatically.',
  'deal',
  [30, 60, 90].flatMap((n) => [
    { ...wait(30), id: 'delay' + n },
    { ...data(['prices', 'history']), id: 'check' + n },
    review(
      'Day ' +
        n +
        '. Check current evidence of availability and a possible renewed offer. Explicitly flag stale listing data.',
      'review' + n,
    ),
    { ...notice('Day ' + n + ' offer review', '{{steps.review' + n + '.output.summary}}'), id: 'notice' + n },
  ]),
  {
    setup:
      'Start after rejection. Requires fresh listing data in Research and a run expiry of at least 95 days in both global and recipe limits.',
    limits: { expiresAfterDays: 95 },
  },
);
analyse(
  acquisition,
  'price-monitor',
  'Listing price monitor',
  null,
  ['prices'],
  'Summarise recent changes by listing and date, excluding unchanged prices. Identify stale checks.',
  { trigger: daily, setup: 'Uses the price history collected by your existing searches.' },
);
analyse(
  acquisition,
  'off-market',
  'Off-market opportunity finder',
  null,
  ['deals'],
  'Compare the incoming planning, auction or off-market feed with existing deals. List genuinely new leads, sources and missing checks.',
  { trigger: event('connector.received'), setup: 'Connect a permitted feed to the authenticated incoming webhook.' },
);
analyse(
  acquisition,
  'agent-relationships',
  'Agent relationship review',
  'contact',
  ['history', 'inbox'],
  'Identify useful introductions, the last contact date and a suitable next check-in. Draft a personalised follow-up.',
);

const viewing = 'Viewings';
analyse(
  viewing,
  'viewing-brief',
  'Viewing preparation',
  'viewing',
  ['inspection', 'viewings', 'documents'],
  'Check calendar clashes, missing listing evidence and travel gaps. Prepare room-by-room questions and a personalised inspection checklist.',
  { trigger: event('record.created', 'viewing', [{ field: 'event_type', op: 'eq', value: 'viewing' }]) },
);
add(
  viewing,
  'viewing-route',
  'Viewing route planner',
  'Order upcoming viewing stops from the first booking using a nearest-neighbour distance estimate. Check appointment times before travelling.',
  null,
  [
    data(['locations'], { allowPostcodes: true }),
    process('route', source),
    review('List the stops in result order, flag time conflicts and say that straight-line distance is not a driving time.'),
    notice('Viewing route'),
  ],
  { setup: 'When enabled and run, sends only UK postcodes to postcodes.io. Dry runs use sample coordinates.' },
);
analyse(
  viewing,
  'voice-walkthrough',
  'Voice walkthrough',
  'viewing',
  ['inspection'],
  'Turn the dictated walkthrough into room notes, potential defects and questions. Separate observations from assumptions.',
  { inputs: [input('Dictate or paste the walkthrough')] },
);
analyse(
  viewing,
  'photo-defects',
  'Viewing photo review',
  'viewing',
  ['inspection', 'documents'],
  'Review supplied image observations and inspection notes for possible damp, cracks and defects. Cite photo references, uncertainty and professional checks.',
  {
    inputs: [input('Photo references and observations from your inspection or vision tool')],
    setup: 'Uses annotations and indexed text. No raw photographs go to AI.',
  },
);
analyse(
  viewing,
  'compare-viewings',
  'Compare viewed properties',
  null,
  ['deals'],
  'Compare the supplied viewing notes against appraisals. Rank properties by return, repair risk and evidence gaps.',
  { inputs: [input('Properties and completed viewing notes')] },
);
analyse(
  viewing,
  'debrief',
  'Viewing debrief and offer review',
  'viewing',
  ['inspection', 'history'],
  'List unanswered debrief questions. Reconcile repairs against the existing allowance and propose the next price check and a draft offer.',
  {
    trigger: event('record.updated', 'viewing', [
      { field: 'status', op: 'changed_to', value: 'completed' },
      { field: 'event_type', op: 'eq', value: 'viewing' },
    ]),
  },
);
add(
  viewing,
  'contractor-enquiry',
  'Request contractor estimates',
  'Ask for an itemised quote for work identified on a viewing. Review the actual email first.',
  'viewing',
  [
    data(['inspection']),
    review(
      'Draft a short contractor enquiry from the repair list. Omit financial appraisal, asking price, access details and personal data. Put just the enquiry in summary.',
    ),
    approve('Email {{inputs.contractorEmail}} about the repair?', result, 'mail'),
    tool('mail', 'email.send', 'Request an estimate', {
      to: '{{inputs.contractorEmail}}',
      subject: 'Request for an itemised estimate',
      body: result,
    }),
    tool(
      'reply',
      'wait.event',
      'Wait three days for a reply',
      { kind: 'email.reply', timeoutDays: 3, matchThreadsFrom: 'mail' },
      { onSuccess: 'answered', onTimeout: 'late' },
    ),
    tool(
      'answered',
      'notify',
      'Review the reply',
      { where: 'today', title: 'Estimate reply received', message: 'Review the contractor response.' },
      null,
    ),
    tool(
      'late',
      'notify',
      'Flag missing reply',
      { where: 'today', title: 'Estimate outstanding', message: 'Check the conversation before chasing.' },
      null,
    ),
  ],
  { inputs: [input('Contractor email', 'contractorEmail', 'email')] },
);

const agents = 'Letting agents';
analyse(
  agents,
  'agent-sla',
  'Agent response monitor',
  'contact',
  ['inbox', 'history'],
  'Check unanswered messages and outstanding promises against the agreed response time. Exclude promises fulfilled in later messages.',
  { inputs: [input('Agreed response time in hours', 'hours', 'number')] },
);
analyse(
  agents,
  'statement-audit',
  'Letting statement audit',
  'contact',
  ['agents', 'questions'],
  'Check recorded rent, fees, missing periods and potential duplicate deductions against agent terms. Identify what still needs posting.',
  {
    trigger: event('statement.received'),
    setup: 'Reports on posted figures and Agent Watch findings. A newly received statement may still need posting.',
  },
);
analyse(
  agents,
  'spend-authority',
  'Spending authority check',
  null,
  ['questions'],
  'Report open repairs above the agreed authority limit with amounts, supporting records and suggested questions.',
  { trigger: daily },
);
analyse(
  agents,
  'arrears',
  'Investigate rent arrears',
  'tenancy',
  ['history', 'jobs'],
  'Check the overdue tenancy, later evidence of payment and unresolved questions. Draft a request for the agent to investigate.',
  { trigger: event('rent.overdue'), task: 'Confirm arrears with letting agent' },
);
analyse(
  agents,
  'inspection-monitor',
  'Inspection report monitor',
  'property',
  ['documents', 'history'],
  'Find the latest inspection report and check when the next is due. Draft a request if evidence is missing.',
  { inputs: [input('Agreed inspection interval in months', 'interval', 'number')] },
);
analyse(
  agents,
  'renew-tenancy',
  'Tenancy renewal review',
  'tenancy',
  ['metrics', 'history', 'documents'],
  'Check term dates, current rent, obligations and evidence needed from the agent. Plan renewal discussions.',
  { setup: 'Use a smart list based on days to term end.', task: 'Review renewal terms' },
);
analyse(
  agents,
  'quarterly-agent',
  'Quarterly agent performance',
  null,
  ['agents', 'questions'],
  'Compare agent scorecards and outstanding findings, quoting the covered periods. Set improvement priorities.',
  { trigger: every('0 9 1 1,4,7,10 *') },
);
analyse(
  agents,
  'void-manager',
  'Void period manager',
  'property',
  ['history', 'jobs', 'documents'],
  'Check marketing activity, readiness, inspection gaps and evidence of lost rent. Request an update on enquiries.',
  { trigger: event('property.empty'), task: 'Review void and marketing plan', due: 0 },
);

const maintenance = 'Maintenance';
analyse(
  maintenance,
  'repair-lifecycle',
  'Repair lifecycle',
  'project',
  ['jobs', 'repairs', 'documents', 'history'],
  'Triage the repair, recurrence, urgency, warranty and quote gaps. Propose the next step and completion evidence required for invoice matching.',
  {
    trigger: event('maintenance.created'),
    task: 'Review repair, quotes and warranty',
    setup: 'Works alongside the existing maintenance project and approvals.',
  },
);
analyse(
  maintenance,
  'repeat-defects',
  'Recurring defect detector',
  'property',
  ['repairs', 'assets'],
  'Group repairs by location, identify repeated defects and flag previous fixes to inspect before authorising work.',
);
analyse(
  maintenance,
  'replacement-plan',
  'Asset replacement forecast',
  'property',
  ['assets', 'repairs', 'documents'],
  'Build a replacement schedule and estimated monthly sinking fund from known lifetimes, installation dates, costs and condition. Mark missing inputs.',
);
analyse(
  maintenance,
  'repair-close',
  'Repair completion and invoice check',
  'email',
  ['message', 'documents', 'repairs'],
  'Compare the invoiced scope with completion records. Flag missing evidence, disputed amounts and the likely maintenance location.',
  { trigger: event('invoice.received') },
);

const money = 'Finance';
analyse(
  money,
  'daily-reconcile',
  'Daily reconciliation review',
  null,
  ['books', 'lines'],
  'Highlight unexplained bank totals, unmatched evidence and transaction descriptions that need review in FreeAgent. Do not post entries.',
  { trigger: daily },
);
add(
  money,
  'possible-duplicates',
  'Duplicate payment detector',
  'Find repeated amounts and check payees, dates and categories before flagging potential duplicates.',
  null,
  [
    data(['lines']),
    process('duplicates', source, { field: 'amount' }),
    review(
      'Review duplicate groups in result only. Distinguish recurring payments and separate entities from likely duplicate payments.',
    ),
    notice('Possible duplicate payments'),
  ],
  { trigger: weekly },
);
analyse(
  money,
  'leakage',
  'Cash leakage detector',
  null,
  ['books', 'lines'],
  'Identify rising charges and recurring costs. Distinguish partial months from complete months and flag potential savings.',
  { trigger: monthly },
);
analyse(
  money,
  'mortgage-monitor',
  'Mortgage rate comparison',
  'property',
  ['loans', 'metrics'],
  'Compare supplied mortgage products to existing borrowing. Include fees, early repayment charges and missing evidence.',
  { inputs: [input('Available lender products, fees and quotation dates')] },
);
analyse(
  money,
  'refinance-watch',
  'Refinance opportunities',
  null,
  ['capital', 'loans'],
  'Rank potential releases after costs, fixed periods and lender constraints. Highlight assumptions.',
  { trigger: monthly },
);
analyse(
  money,
  'recycle-capital',
  'Capital recycling planner',
  null,
  ['capital', 'deals'],
  'Match each potential purchase to one owning entity. Respect reserves, commitments and missing budgets. Separate available cash from forecast release.',
  { trigger: weekly },
);
analyse(
  money,
  'anomaly',
  'Financial anomaly review',
  null,
  ['lines', 'books'],
  'Flag unusual transactions against the available baseline. Identify timing issues and gaps in the comparison.',
  { trigger: weekly },
);
analyse(
  money,
  'tax-evidence',
  'Tax evidence organiser',
  'property',
  ['documents', 'lines'],
  'Produce an accountant checklist of available documents and potentially missing receipts with dates and transaction references.',
);
analyse(
  money,
  'monthly-close',
  'Monthly financial close',
  null,
  ['books', 'questions'],
  'Prepare the previous month close checklist. Highlight unresolved agent issues, bank items and missing information.',
  { trigger: monthly },
);

const docs = 'Documents';
const kinds = {
  'mortgage-offer': ['Mortgage offer', 'lender, rate, balance, fees, expiry and conditions'],
  'gas-safety': ['Gas safety certificate', 'inspection date, engineer, appliances, failures and next check'],
  eicr: ['Electrical inspection', 'C1, C2, FI and C3 observations, recommended actions and reinspection date'],
  epc: ['Energy certificate', 'EPC band, expiry, property match and improvements'],
  insurance: ['Insurance schedule', 'insurer, cover, exclusions, rebuild cost, premium and renewal'],
  tenancy: ['Tenancy agreement', 'parties, term dates, rent, deposit and obligations'],
  quotation: ['Contractor quotation', 'trade, labour, materials, VAT, exclusions and proposed budget lines'],
  survey: ['Survey defects', 'defect location, severity, recommended checks and cost evidence'],
  completion: ['Completion statement', 'purchase price, fees, taxes and proposed acquisition breakdown'],
  warranty: ['Asset warranty', 'asset, serial number, contractor, dates, location and exclusions'],
};
for (const [slug, [name, fields]] of Object.entries(kinds)) {
  analyse(
    docs,
    'read-' + slug,
    name + ' reader',
    'property',
    ['documents'],
    'Extract ' +
      fields +
      ' from the latest matching document. Cite file and supporting wording. Flag conflicts and unverified fields for review.',
    { setup: 'Requires indexed text or OCR on the attached property or linked project.' },
  );
}
analyse(
  docs,
  'inbox-documents',
  'Document inbox triage',
  'email',
  ['documents'],
  'Classify each indexed attachment, identify its property and propose a filing destination and outstanding actions.',
  { trigger: event('email.received'), setup: 'Limit enrolment to relevant messages. Uploaded files must finish indexing.' },
);
analyse(
  docs,
  'supersession',
  'Document supersession',
  'property',
  ['documents', 'certificates'],
  'Compare matching versions by asset and issue date. Identify the replacement, conflicting dates and suggested reminders. Retain both originals.',
);

const communication = 'Communications';
analyse(
  communication,
  'commitments',
  'Promises and commitments',
  'email',
  ['message', 'inbox'],
  'Find unresolved commitments with responsible person, quoted evidence, promised date and suggested follow-up. Check subsequent replies.',
  {
    trigger: event('email.received'),
    task: 'Review outstanding commitments',
    setup: 'Use for linked property conversations. Confirm the task and set the promised deadline.',
  },
);
analyse(
  communication,
  'call-actions',
  'Call commitments',
  'call',
  [],
  'Extract commitments, deadlines and next steps from the completed call summary. Distinguish confirmed and tentative arrangements.',
  { trigger: event('call.completed') },
);
analyse(
  communication,
  'meeting-actions',
  'Meeting commitments',
  'property',
  ['history'],
  'Compare meeting notes to logged activity and extract outstanding promises, owners and dates.',
  { inputs: [input('Meeting notes or transcript')], task: 'Check meeting commitments' },
);
analyse(
  communication,
  'priority-mail',
  'Prioritise correspondence',
  'email',
  ['message'],
  'Classify the email, urgency, property match and deadline. Explain the priority and indicate when no action is needed.',
  { setup: 'Use after the existing deterministic inbox filters.' },
);
analyse(
  communication,
  'questions',
  'Unanswered questions',
  'email',
  ['inbox'],
  'Pair each question with any later answer and list only unresolved questions with suggested follow-up.',
);
analyse(
  communication,
  'weekly-mail',
  'Weekly property correspondence',
  'property',
  ['inbox', 'history'],
  'Summarise this week’s correspondence, decisions and owners of outstanding actions. State the date range covered.',
);
analyse(
  communication,
  'conflicts',
  'Contradictory statements',
  'contact',
  ['history', 'inbox'],
  'Identify conflicting dates, promises or amounts. Quote both sources and suggest a neutral clarification.',
);
analyse(
  communication,
  'reply-draft',
  'Draft a contextual reply',
  'email',
  ['message', 'inbox'],
  'Prepare a reply in the supplied tone based on prior correspondence. Flag unclear commitments separately and do not send.',
  { inputs: [input('Preferred tone and instructions')] },
);
analyse(
  communication,
  'convert-to-work',
  'Turn a conversation into work',
  'email',
  ['message', 'inbox'],
  'Identify whether this needs a project, maintenance job or standalone task. Provide an actionable task brief and check for duplicates.',
  { task: 'Review work from correspondence' },
);

const planning = 'Portfolio and goals';
analyse(
  planning,
  'digital-twin',
  'Property digital twin',
  'property',
  ['assets', 'metrics', 'repairs', 'certificates', 'documents'],
  'Prepare an asset and condition summary with valuation, debt, current cash flow, risks, compliance and evidence gaps. Estimate three-year expenditure where supported.',
);
analyse(
  planning,
  'sale-options',
  'Equity release comparison',
  null,
  ['capital', 'loans'],
  'Compare release or sale options against the target and likely lost income. Keep owners separate and flag taxes, fees and missing evidence.',
  { inputs: [input('Target capital in pounds', 'target', 'number')] },
);
for (const [slug, name, stress] of [
  ['rate-rise', 'Interest rates rise two points', { rateRisePoints: 2, stressFixed: true }],
  ['void', 'Two months vacant per home', { voidMonthsPerProperty: 2 }],
  ['repair', 'Unexpected £10,000 repair', { bigRepairGbp: 10000 }],
  ['income', 'Quarter of annual rent lost', { rentDropPercent: 25 }],
  ['combined', 'Combined cash flow stress', { rateRisePoints: 2, voidMonthsPerProperty: 2, bigRepairGbp: 10000 }],
])
  analyse(
    planning,
    'stress-' + slug,
    name,
    'property',
    ['stress'],
    'Compare base and stressed cash flow for the attached property’s owner. Report the first reserve breach, worst month and missing assumptions.',
    { read: stress },
  );
add(
  planning,
  'value-fall',
  'Property values fall 15%',
  'Estimate the effect of a valuation drop on equity for the attached property.',
  'property',
  [
    data(['metrics']),
    process('calculate', '{{steps.evidence.output.value.valuation}}', { method: '*', other: 0.85 }),
    tool('equity', 'data.process', 'Deduct debt', {
      operation: 'calculate',
      method: '-',
      value: '{{steps.result.output.value}}',
      other: '{{steps.evidence.output.value.debt}}',
    }),
    notice('Stressed equity', 'Estimated valuation £{{steps.result.output.value}} · equity £{{steps.equity.output.value}}'),
  ],
);
analyse(
  planning,
  'regulation',
  'Tax and compliance change review',
  'property',
  ['certificates', 'metrics'],
  'Model the supplied changes against existing obligations. Distinguish proposals from confirmed requirements and list evidence needed for professional advice.',
  { inputs: [input('Proposed changes, effective dates and expected costs')] },
);
analyse(
  planning,
  'acquisition-goal',
  'Persistent acquisition goal',
  null,
  ['deals', 'prices', 'capital'],
  'Review the saved buy box and current evidence. Rank candidates, reconsider price reductions, check capital, identify next viewings and propose offers for owner review. Explain why deals fail.',
  {
    trigger: weekly,
    setup:
      'Configure Research and Buy box first. Edit the goal in the review prompt before enabling. Use linked recipes for approved outreach.',
  },
);

const local = 'Without AI';
add(
  local,
  'repair-keywords',
  'Flag urgent repair emails',
  'Look for warning words in an incoming email. Only matching messages appear on Today.',
  'email',
  [
    data(['message']),
    process('classify', '{{steps.evidence.output.value.body}}', { other: 'leak, flooding, no heating, gas smell, unsafe' }),
    tool('check', 'branch', 'Any matches?', {
      rules: [{ when: 'steps.result.output.count > 0', goto: 'today' }],
      else: 'skip',
    }),
    {
      ...notice('Check repair email', 'Matched {{steps.result.output.value}} in {{steps.evidence.output.value.subject}}'),
      next: null,
    },
    tool('skip', 'data.process', 'No matches', { operation: 'store', value: 'No repair keywords found' }),
  ],
  { trigger: event('email.received'), setup: 'A supplementary alert. Keep emergency reporting channels in place.' },
);
add(
  local,
  'jobs-digest',
  'Weekly workload count',
  'Count open tasks across projects, up to the first 80 due. Show the total on Today.',
  null,
  [
    data(['jobs']),
    process('aggregate', source, { method: 'count' }),
    notice('Weekly workload', 'Outstanding jobs (up to 80) · {{steps.result.output.value}}'),
  ],
  { trigger: weekly },
);
add(
  local,
  'asset-sheet',
  'Prepare a property fact sheet',
  'Combine property details and financial metrics into a Markdown report in the run history.',
  'property',
  [
    data(['assets', 'metrics']),
    tool('combine', 'data.process', 'Link property details to financials', {
      operation: 'merge',
      value: '{{steps.evidence.output.value.assets}}',
      other: '{{steps.evidence.output.value.metrics}}',
    }),
    process('document', '{{steps.combine.output.value}}', { title: 'Property fact sheet' }),
    notice('Property fact sheet ready', 'Open this run to see the report.'),
  ],
);
add(
  local,
  'rent-check',
  'Compare a proposed rent',
  'Check a proposed monthly rent against the current figure. Show the monthly difference, or flag missing numbers.',
  null,
  [
    tool('current', 'data.process', 'Save current rent', { operation: 'store', value: '{{inputs.current}}' }),
    {
      ...process('compare', '{{inputs.proposed}}', { other: '{{steps.current.output.value}}', numericOnly: true }),
      next: { onSuccess: 'today', onFailure: 'missing' },
    },
    { ...notice('Monthly rent change', 'Change per month £{{steps.result.output.value.difference}}'), next: null },
    tool('missing', 'notify', 'Check figures', {
      where: 'today',
      title: 'Check your rent figures',
      message: 'Enter both monthly rent figures.',
    }),
  ],
  { inputs: [input('Current monthly rent', 'current', 'number'), input('Proposed monthly rent', 'proposed', 'number')] },
);
add(agents,'agent-escalate','Escalate overdue agent promises','Check progress after the follow-up window.','property',
  [notice('Still waiting for the agent','{{inputs.promise}} · Due {{inputs.dueOn}}. Review evidence before escalating.')],{trigger:event('promise.escalate')});
add(agents,'agent-promise-due','Follow up an agent promise','Check the original task before chasing.','property',
  [notice('Agent follow-up due','{{inputs.promise}} · Due {{inputs.dueOn}}')],{trigger:event('promise.due')});
add(agents,'rent-shortfall','Check partial rent','Investigate the balance before contacting the agent.','tenancy',
  [notice('Part payment · {{inputs.propertyName}}','£{{inputs.amount}} outstanding for {{inputs.dueOn}}. Check the statement and bank receipt.')],{trigger:event('rent.shortfall')});
analyse(agents,'rent-anniversary','Rent review anniversary','tenancy',['history','metrics'],
  'Compare current rent to the supplied target and local evidence. Draft questions for the letting agent. Never issue a rent notice.',{trigger:event('rent.review')});
analyse(agents,'month-end-agent','Monthly agent reconciliation',null,['agents','questions'],
  'Reconcile the previous month by property. List missing statements, unresolved deductions and evidence needed.',{trigger:monthly});
analyse(agents,'agent-certificate','Request missing certificate','compliance',['documents','history'],
  'Check for a replacement document before drafting a request to the letting agent.',{trigger:event('compliance.expiring')});
for (const [slug,name,check] of [
  ['lead','Screen a prospect','Check address, asking price, rent and missing particulars'],
  ['viewing','Prepare a viewing','Prepare an inspection checklist and questions for the agent'],
  ['offer','Review an offer','Check maximum bid and offer conditions'],
  ['legal','Progress conveyancing','Check searches, survey, lender and outstanding legal evidence'],
  ['complete','Completion handover','Check keys, completion statement, insurance and ownership records'],
  ['works','Review refurbishment','Check works, quotes, dependencies and spend against appraisal'],
  ['refinance','Prepare refinance','Check valuation evidence, loan terms and cash released'],
]) analyse(acquisition,'stage-'+slug,name,'deal',['history','metrics'],check+'. Recommend the next action. Do not make commitments.',{setup:'Enable a copy and select it in a deal column’s settings.'});

export const WORKFLOWS = built;
export async function catalogue(db) {
  const stored = await listRecipes(db, { isExample: true, includeHidden: true });
  const templates = new Map();
  for (const r of [...EXAMPLE_RECIPES, ...built, ...stored]) {
    const key = r.slug || r.id;
    const previous = templates.get(key);
    templates.set(key, {
      key,
      name: r.name,
      description: r.description,
      group: r.group || previous?.group || 'Original recipes',
      tags: r.tags || [],
      target: r.target || r.attached_record_type || null,
      inputs: r.inputs || [],
      trigger: r.trigger || manual,
      steps: r.steps,
      setup: r.setup || previous?.setup || '',
      limits: r.limits || {},
      enabled: false,
      is_example: true,
    });
  }
  return [...templates.values()];
}
export async function installExample(db, key, actor) {
  const example = (await catalogue(db)).find((r) => r.key === key);
  if (!example) throw notFound('Unknown marketplace example.');
  return createRecipe(
    db,
    { ...example, attached_record_type: example.target, is_example: false, enabled: false },
    { actor, marketplaceSource: key },
  );
}
