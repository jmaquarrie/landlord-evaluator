// Every kind of step, in the words people see. A new step starts from its defaultConfig.
import { DATA_STEPS } from '../../../lib/workflowSteps.js';
import { canonicalType } from '../../../lib/recipeTypes.js';

const stepSvg = (d) => (
  <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

export const STEP_GROUPS = [
  { id: 'contact', label: 'Contact someone' },
  { id: 'wait', label: 'Wait and decide' },
  { id: 'me', label: 'Tell or ask me' },
  { id: 'records', label: 'Keep things up to date' },
  { id: 'find', label: 'Find things out' },
  { id: 'more', label: 'More', folded: true },
];

export const STEP_TYPES = [
  ...DATA_STEPS.map((d) => ({ ...d, group: 'more', icon:stepSvg(<path d="M4 5h16v14H4zM4 10h16M10 10v9"/>) })),
  {
    type: 'research.find',
    group: 'find',
    label: 'Find people',
    description: 'Look through your contacts, such as three roofers.',
    icon: stepSvg(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>),
    defaultConfig: { trade: '', count: 3 },
  },
  {
    type: 'research.web',
    group: 'find',
    label: 'Find people online',
    description: 'Such as five electricians near you, by rating and distance.',
    icon: stepSvg(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></>),
    defaultConfig: { what: '', near: '', withinMiles: 15, count: 5, saveAsContacts: true },
  },
  {
    type: 'email.send',
    group: 'contact',
    label: 'Send an email',
    description: 'Write it once. Names and addresses fill themselves in.',
    icon: stepSvg(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>),
    defaultConfig: { to: '{{contact.email}}', subject: '', body: '', commits: false },
  },
  {
    type: 'sms.send',
    group: 'contact',
    label: 'Send a text',
    description: 'A short message to their phone.',
    icon: stepSvg(<path d="M4 5h16v11H8l-4 4V5Z" />),
    defaultConfig: { to: '{{contact.phone}}', body: '' },
  },
  {
    type: 'call.place',
    group: 'contact',
    label: 'Make a phone call',
    description: 'An AI rings them, says what you want and tells you what was said.',
    icon: stepSvg(<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9 11a16 16 0 0 0 4 4l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2.9Z" />),
    defaultConfig: { to: '{{contact.phone}}', contactName: '{{contact.name}}', brief: '', gatherInfoOnly: true },
  },
  {
    type: 'notify',
    group: 'me',
    label: 'Send me an alert',
    description: 'Pops up on your phone.',
    icon: stepSvg(<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></>),
    defaultConfig: { title: '', message: '', priority: 'default' },
  },
  {
    type: 'notify',
    group: 'me',
    label: 'Put a note on Today',
    description: 'Stays on your Today page until you clear it.',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4M8 14h8" /></>),
    defaultConfig: { where: 'today', title: '', message: '' },
  },
  {
    type: 'notify',
    group: 'me',
    label: "Add to Today’s priorities",
    description: 'Stays on your Today page until you clear it.',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4M8 14h8" /></>),
    defaultConfig: { where: 'today', asPriority:true, title: '', message: '' },
  },
  {
    type: 'wait.duration',
    group: 'wait',
    label: 'Wait a while',
    description: 'Pause for some hours or days.',
    icon: stepSvg(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
    defaultConfig: { days: 1 },
  },
  {
    type: 'wait.event',
    group: 'wait',
    label: 'Wait for a reply',
    description: 'Carry on when they answer, or do something else if they don’t.',
    icon: stepSvg(<><path d="M12 6v6l4 2" /><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v5h-5" /></>),
    defaultConfig: { kind: 'email.reply', timeout: '2d' },
  },
  {
    type: 'for_each',
    group: 'wait',
    label: 'For each person',
    description: 'Do the same steps for everyone in a list, each at their own pace.',
    icon: stepSvg(<><circle cx="6" cy="6" r="2" /><circle cx="6" cy="12" r="2" /><circle cx="6" cy="18" r="2" /><path d="M11 6h9M11 12h9M11 18h9" /></>),
    defaultConfig: { items: '', as: '', start: '', waitForAll: true },
  },
  {
    type: 'wait.all',
    group: 'wait',
    label: 'Wait for everyone',
    description: 'Carry on when everyone in a list has replied, or time runs out.',
    icon: stepSvg(<><circle cx="9" cy="8" r="3" /><path d="M3 20c0-4 2.5-6 6-6 1.5 0 2.8.4 3.8 1.1" /><circle cx="17" cy="16" r="4.5" /><path d="M17 14v2l1.5 1" /></>),
    defaultConfig: { for: '', until: 'replied', timeoutDays: 5 },
  },
  {
    type: 'if',
    group: 'wait',
    label: 'If this, then that',
    description: 'Do different things depending on what happened.',
    icon: stepSvg(<><path d="M12 3l2.2 5.3L20 10l-5.3 2.2L12 18l-2.2-5.3L4 10l5.3-2.2L12 3Z" /></>),
    defaultConfig: { rules: [{ condition: '', action: 'custom', note: '', goto: '' }], else: '' },
  },
  {
    type: 'branch',
    group: 'more',
    label: 'Pick one path',
    description: 'Like “If this, then that”, but only the first match counts.',
    icon: stepSvg(<><circle cx="6" cy="6" r="2" /><circle cx="18" cy="6" r="2" /><circle cx="18" cy="18" r="2" /><path d="M8 6h8M6 8v4a4 4 0 0 0 4 4h6" /></>),
    defaultConfig: { rules: [{ condition: '', action: 'custom', goto: '' }], else: '' },
  },
  {
    type: 'approval.ask',
    group: 'me',
    label: 'Ask me first',
    description: 'Stop until you say yes or no.',
    icon: stepSvg(<><path d="M12 2.5 4.5 5.5v4.5c0 4.1 3 7.7 7.5 9 4.5-1.3 7.5-4.9 7.5-9V5.5L12 2.5Z" /><path d="m9 12 2 2 4-4" /></>),
    defaultConfig: { title: 'Is this OK to go ahead?', summary: '', expiresInHours: 48, options: [] },
  },
  {
    type: 'ask.choice',
    group: 'me',
    label: 'Ask me to choose',
    description: 'Pick one from a list, or type an answer. It waits until you do.',
    icon: stepSvg(<><path d="M9 6h11M9 12h11M9 18h11" /><path d="m3 6 1 1 2-2M3 12l1 1 2-2" /><circle cx="4.5" cy="18" r="1" /></>),
    defaultConfig: { title: '', summary: '', options: '', optionLabel: '', remindEveryDays: 7 },
  },
  {
    type: 'calendar.add',
    group: 'records',
    label: 'Add to my calendar',
    description: 'Pencil in a time, or book it.',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>),
    defaultConfig: { calendar: 'work', title: '', startAt: '', endAt: '', tentative: true },
  },
  {
    type: 'log',
    group: 'records',
    label: 'Write a note',
    description: 'Keep a note on the record.',
    icon: stepSvg(<><path d="m3 11 9-7 9 7" /><path d="M5 10v10h14V10" /></>),
    defaultConfig: { entryType: 'note', text: '' },
  },
  {
    type: 'task.add',
    group: 'records',
    label: 'Add a task',
    description: 'Put a job on your task list.',
    icon: stepSvg(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="m8 12 3 3 5-6" /></>),
    defaultConfig: { name: '', description: '', dueInDays: 7 },
  },
  {
    type: 'table.add',
    group: 'records',
    label: 'Add to a table',
    description: 'AI reads something and fills in a row.',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9.5h18M3 15h18M9 9.5V20" /></>),
    defaultConfig: { tableId: '', text: '', values: {} },
  },
  {
    type: 'table.write',
    group: 'records',
    label: 'Fill in a table',
    description: 'Write a row yourself, and update it as you learn more.',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9.5h18M9 9.5V20M12.5 16h5" /></>),
    defaultConfig: { table: '', key: '', row: {}, columns: [] },
  },
  {
    type: 'webhook.send',
    group: 'more',
    label: 'Send a webhook',
    description: 'Post to another system, such as Zapier or your own app.',
    icon: stepSvg(<><path d="M4 12h16"/><path d="m13 5 7 7-7 7"/></>),
    defaultConfig: { url: '', method: 'POST', body: '', headers: [] },
  },
  {
    type: 'record.update',
    group: 'records',
    label: 'Change a detail',
    description: 'Such as a stage, a tag or a follow-up date.',
    icon: stepSvg(<><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="m13 7 4 4" /></>),
    defaultConfig: { field: '', value: '', updates: [] },
  },
  {
    type: 'record.create',
    group: 'records',
    label: 'Create a record',
    description: 'Make a task, project, deal, contact, company, viewing or note.',
    icon: stepSvg(<><path d="M12 5v14M5 12h14" /></>),
    defaultConfig: { recordType: 'task', fields: {} },
  },
  {
    type: 'record.associate',
    label: 'Link two records',
    description: 'Connect the record this step is about with another one.',
    icon: stepSvg(<><path d="M9 15l6-6"/><path d="M7 12H5a3 3 0 0 0 0 6h2"/><path d="M17 12h2a3 3 0 0 1 0 6h-2"/></>),
    defaultConfig: { targetType: '', targetId: '', relation: '' },
  },
  {
    type: 'file.save',
    group: 'records',
    label: 'Save their files',
    description: 'Keep what they attached with the property.',
    icon: stepSvg(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" /><path d="M12 10v6M9 13l3 3 3-3" /></>),
    defaultConfig: { fromStep: '', tag: '' },
  },
  {
    type: 'recipe.start',
    group: 'records',
    label: 'Start another recipe',
    description: 'Put this record into another of your recipes.',
    icon: stepSvg(<><circle cx="12" cy="12" r="9" /><path d="m10 8 6 4-6 4V8Z" /></>),
    defaultConfig: { recipeId: '' },
  },
  {
    type: 'ai.decide',
    group: 'find',
    label: 'Ask AI',
    description: 'Compare quotes, pull out a date, or write something for you.',
    icon: stepSvg(<path d="M12 3l2.2 5.3L20 10l-5.3 2.2L12 18l-2.2-5.3L4 10l5.3-2.2L12 3Z" />),
    defaultConfig: { prompt: '', rules: [] },
  },
];

export function stepMeta(type) {
  const normalized = canonicalType(type);
  return STEP_TYPES.find((s) => s.type === normalized) || {
    type,
    group: 'more',
    label: 'Something else',
    description: 'A step made outside the builder.',
    icon: stepSvg(<circle cx="12" cy="12" r="4" />),
    defaultConfig: {},
  };
}

export function stepTheme(type) {
  const t = canonicalType(String(type || ''));
  if (t.startsWith('research')) {
    return {
      iconBox: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-500/20',
      badge: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-500/20',
      tagTone: 'purple',
    };
  }
  if (t === 'email.send' || t === 'sms.send' || t === 'notify') {
    return {
      iconBox: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-500/20',
      badge: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-500/20',
      tagTone: 'info',
    };
  }
  if (t.startsWith('wait') || ['branch', 'if', 'for_each'].includes(t)) {
    return {
      iconBox: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-500/20',
      badge: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-500/20',
      tagTone: 'warning',
    };
  }
  if (t === 'call.place') {
    return {
      iconBox: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20',
      badge: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20',
      tagTone: 'success',
    };
  }
  if (t === 'ai.decide') {
    return {
      iconBox: 'bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-500/20',
      badge: 'bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-500/20',
      tagTone: 'purple',
    };
  }
  if (t === 'approval.ask' || t === 'ask.choice') {
    return {
      iconBox: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-500/20',
      badge: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-500/20',
      tagTone: 'danger',
    };
  }
  return {
    iconBox: 'bg-brand-soft text-brand ring-1 ring-inset ring-brand/20',
    badge: 'bg-brand-soft text-brand ring-1 ring-inset ring-brand/20',
    tagTone: 'accent',
  };
}
