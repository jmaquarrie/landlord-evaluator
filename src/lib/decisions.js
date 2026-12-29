import { calendarDay } from './calendar.js';

const londonTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

// A datetime-local field represents UK wall time, even while travelling.
// Round-trip both GMT and BST to reject missing spring hours and handle repeated autumn hours.
export function decisionTime(input, now = Date.now()) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(input)) return null;
  const utc = Date.parse(input + ':00Z');
  for (const time of [utc - 3600000, utc]) {
    if (time > now && calendarDay(time) + 'T' + londonTime.format(time) === input) return time;
  }
  return null;
}

export function decisionPresets(now = Date.now()) {
  const today = calendarDay(now);
  const day = new Date(today);
  const plus = (n) => new Date(+day + n * 86400000).toISOString().slice(0, 10);
  const monday = plus(8 - (day.getUTCDay() || 7));
  const month = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  return [
    ['Today at 6 pm', today + 'T18:00'],
    ['Tomorrow', plus(1) + 'T06:00'],
    ['Next week', monday + 'T06:00'],
    ['Next month', month + 'T06:00'],
  ].map(([label, input]) => ({ label, input, time: decisionTime(input, now) }));
}

const reasons = {
  start_maintenance: 'Your letting agent reported a possible repair. Decide whether to open a maintenance project.',
  post_statement: 'Check the agent’s statement before posting the transactions to your accounts.',
  add_lines: 'Check the extracted amounts before adding them to the ledger.',
  explain: 'Check the proposed allocation before it changes your FreeAgent records.',
  file_document: 'Confirm where this attachment should be filed.',
  project_follow_up: 'Confirm whether to add the suggested follow-up to the project.',
  publish_agent: 'Check the agent instructions and settings before sharing them with another service.',
  approve_emails: 'Check who this email goes to and what it says before the recipe sends it.',
  page_change: 'Check the current and proposed values before applying this change.',
  send_email: 'Review the recipient and draft before this email is sent.',
  email: 'Check the draft and recipient before allowing this email to be sent.',
  message: 'Review the message before it goes out.',
  task: 'A task has been proposed. Check the work and timing before it goes ahead.',
  ledger: 'Check the proposed entries before they change your accounts.',
  freeagent: 'Check the proposed change before it is applied in FreeAgent.',
  payment: 'Verify the amount and recipient before approving this payment.',
  call: 'Check the call details before allowing the next action.',
  recipe: 'This recipe has paused for your approval before it can continue.',
};
export function decisionReason(item) {
  const p = item.payload || {};
  const explicit = [p.reason, p.review?.reason, ...(Array.isArray(p.reasons) ? p.reasons : [])]
    .filter((s) => typeof s === 'string' && s.trim())
    .join(' ');
  if (explicit) return explicit;
  if (item.dedupe_key?.startsWith('repair:') && item.summary) return item.summary;
  if (p.onDone?.complianceRequested?.length)
    return 'Certificates are missing or due for renewal. Check the list before contacting the letting agent.';
  if (p.action === 'send_email' || item.kind === 'email') {
    const recipient = Array.isArray(p.to) ? p.to[0] : p.to;
    if (typeof recipient === 'string' && recipient.trim()) {
      const more = Array.isArray(p.to) && p.to.length > 1 ? ' and ' + (p.to.length - 1) + ' more' : '';
      return 'Check the draft before it goes to ' + recipient + more + '.';
    }
  }
  if (p.mustChoose) return p.options?.length ? 'The recipe is waiting for you to choose.' : 'The recipe is waiting for your answer.';
  if (['place_call', 'direct_call', 'recipe_call'].includes(p.action)) return `NectarOS rings ${p.name || p.to} as soon as you press Call now.`;
  if (p.action === 'recipe_text') return `This text goes to ${p.name || p.to} as soon as you press Send.`;
  if (p.action === 'record_change')
    return p.operation === 'create'
      ? 'Check the proposed details before creating this record.'
      : 'Check which fields will change before updating this record.';
  if (Object.hasOwn(reasons, p.action)) return reasons[p.action];
  if (p.review?.summary) return String(p.review.summary);
  if (p.options?.length) return item.record_type === 'recipe_run'
    ? 'Choose an option to tell the recipe which step to take next.'
    : 'Choose an option before approving the proposed action.';
  if (item.record_type === 'recipe_run' && p.callOutput) return 'Review the call outcome before the recipe continues.';
  if (Object.hasOwn(reasons, item.kind)) return reasons[item.kind];
  return item.summary || (typeof p.question === 'string' && p.question) || 'The requester needs your permission to proceed and supplied no further reason.';
}

const verbs = {
  file_document: 'File it', add_lines: 'Check lines', start_maintenance: 'Start repair', post_statement: 'Post statement', explain: 'Explain payment',
  project_follow_up: 'Add task', publish_agent: 'Publish agent', approve_emails: 'Check emails', send_email: 'Check email', place_call: 'Check call', direct_call: 'Check call', recipe_call: 'Check call', recipe_text: 'Check text', send_whatsapp: 'Check message', page_change: 'Check change',
};
/** What the button on a waiting decision says. It opens the decision's own window; nothing happens until the button there. */
export function decisionVerb(item) {
  const p = item.payload || {};
  if (p.mustChoose || p.options?.length) return 'Answer';
  if (p.action === 'record_change') return p.operation === 'create' ? 'Check record' : 'Check change';
  if (Object.hasOwn(verbs, p.action)) return verbs[p.action];
  return item.kind === 'email' ? 'Check email' : 'Review';
}

const recordPages = {
  email: '/email/',
  property: '/property/',
  project: '/project/',
  contact: '/contact/',
  company: '/company/',
  entity: '/entity/',
  deal: '/deal/',
  statement: '/statement/',
  viewing: '/viewings/',
  call: '/calls/',
  recipe_run: '/recipes/runs/',
};
/** The page of the record a decision is about, or null when it names none that has a page. */
export function decisionHref(item) {
  const p = item.payload || {};
  if (p.action === 'record_change' && typeof p.path === 'string') return p.path;
  const refs = p.references || {};
  const candidates = [
    [item.record_type, item.record_id],
    ['email', p.emailId],
    ['contact', p.contactId],
    ['project', p.project_id || refs.project_id?.id],
    ['property', p.property_id || refs.property_id?.id],
    ['deal', refs.deal_id?.id],
    ['contact', refs.contact_id?.id],
    ['recipe_run', p.runId],
  ];
  for (const [type, id] of candidates)
    if (id && Object.hasOwn(recordPages, type)) return '#' + recordPages[type] + encodeURIComponent(id);
  if (item.record_type === 'workshop_agent') return '#/settings/agents';
  if (item.record_type === 'recipe_preview') return '#/settings/recipes';
  return item.entity_id ? '#/entity/' + encodeURIComponent(item.entity_id) : null;
}
