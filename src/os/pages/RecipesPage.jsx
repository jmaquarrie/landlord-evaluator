import {activityTypes} from '../../lib/activityTypes.js';
import LinkedText from '../components/LinkedText.jsx';
import {ActivityButton} from '../components/Activity.jsx';
import { hashQuery, useNewLink } from '../../router.js';
import SendFrom from '../components/SendFrom.jsx';
import EnrolRecords from '../components/EnrolRecords.jsx';
import { RowTick, TickedBar, useTicked } from '../components/SelectRows.jsx';
import SequenceBuilder, { TimelineStep } from '../components/SequenceBuilder.jsx';
import { registerDates, isSequence, sequenceFields, sequenceProblem } from '../../lib/sequence.js';
import { describeStepRun } from '../../lib/stepSummary.js';
import { withRecordTags } from '../../lib/recipeTags.js';
import { objectLabelFor, objectStepPresetsFor, STEP_OBJECT_FILTER_OPTIONS } from '../../lib/recipeObjectSteps.js';
import TemplateVariablePicker from '../components/TemplateVariablePicker.jsx';
import RecipeVersionsPanel from '../components/RecipeVersionsPanel.jsx';
import RecipeMetricsBar from '../components/RecipeMetricsBar.jsx';
import RecipeWorkflowSettings from '../components/RecipeWorkflowSettings.jsx';
import { CREATABLE_RECORD_TYPES, TAG_MODES, VALUE_TRANSFORMS, WEEKDAYS as DELAY_WEEKDAYS } from '../../lib/workflowHelpers.js';
import { callHoursText, mergeChecks, safetyScore as scoreOf, stepsToContinue } from '../../lib/recipeGuards.js';
import { dealStages } from '../../lib/defaults.js';
import { summariseEnrolment } from '../../lib/recipeEnrolment.js';
import DuplicateRecipe from '../components/DuplicateRecipe.jsx';
import { CHANGEABLE, RECORD_RELATIONS, eventType, isResultWait, RECIPE_EVENT_TYPES, RESULT_WAITS } from '../../lib/recipeStarts.js';
import { recordOptionLabel } from '../../lib/recordLabel.js';
import { cloneRecipe } from '../duplicateRecipe.js';
import { RefineBrief, SafetySummary, ScoreRing } from '../components/RecipeGuards.jsx';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, EmptyState, Info, Modal, Notice, Segmented, Select, Tag, TextArea, TextInput, Toggle, cx, Chip, IconButton, TextButton, BackLink, Heading, tabClass, Input, Glyph, Caret } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { useKept } from '../../lib/remembered.js';
import { api, useLoad } from '../api.js';
import { confirmDialog, promptDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer, Table, ActionsMenu } from '../components.jsx';
import { useSession } from '../session.jsx';

const EventEnrolmentEditor = lazy(() => import('../components/EventEnrolmentEditor.jsx').then((m) => ({ default: m.EventEnrolmentEditor })));
const RecipeHistoryPanel = lazy(() => import('../components/RecipeHistoryPanel.jsx'));

const LONDON_TZ = 'Europe/London';
const RUN_FINISHED = ['completed', 'failed', 'cancelled', 'expired'];

export function formatLondonTime(iso, opts = {}) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', {
    timeZone: LONDON_TZ,
    weekday: opts.weekday ?? 'short',
    day: 'numeric',
    month: 'short',
    ...(opts.year ? { year: 'numeric' } : {}),
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const LOCKED_SAFETY_RULES = [
  { id: 'kill_switch', title: 'Global kill switch checked before every step', detail: 'Turning on the kill switch immediately stops all outbound calls, SMS, emails, and commits.' },
  { id: 'ai_disclosure', title: 'Mandatory AI disclosure on every call', detail: 'Calls always begin with: "Hi, I\'m an AI assistant calling on behalf of the property owner."' },
  { id: 'do_not_call', title: 'Do-not-call contacts blocked', detail: 'Contacts marked do-not-call are skipped automatically across all steps and loops.' },
  { id: 'calling_hours', title: 'Calling hours enforced (Europe/London)', detail: 'Calls go out only in the hours you set in Settings, and wait outside them. You can turn the hours off, or press Run now on one call.' },
  { id: 'daily_caps', title: 'Daily & per-contact rate caps', detail: 'Global daily call cap and per-contact daily attempt cap cannot be exceeded by any recipe.' },
  { id: 'run_caps', title: 'Per-run call & duration caps (tighten-only)', detail: 'Runs can tighten limits at start time, never loosen them beyond recipe or global maximums.' },
  { id: 'run_expiry', title: 'Automatic run expiry deadline', detail: 'Waiting runs expire cleanly after the configured number of days so stale runs never linger.' },
  { id: 'approval_before_commit', title: 'Human approval before commits or spend', detail: 'Bookings, offers, or actions that commit money or agreements must pause for owner approval.' },
  { id: 'no_raw_secrets', title: 'No API keys or secrets exposed to recipes', detail: 'Provider tokens remain write-only on the server and are never readable from templates.' },
  { id: 'audit_idempotency', title: 'Immutable audit trail & idempotency keys', detail: 'Every step, message, call, and approval decision is logged and guarded against duplicate sends.' },
  { id: 'retention_mock_default', title: 'Recording retention & safe mock defaults', detail: 'Recordings expire after retention limits and new setups default to mock providers.' },
];

const MOCK_SCENARIOS = [
  { value: 'booked', label: 'booked — Contact agrees and books slot' },
  { value: 'quote_given', label: 'quote_given — Contractor gives a price quote' },
  { value: 'over_budget', label: 'over_budget — Quote exceeds budget limit' },
  { value: 'no_answer', label: 'no_answer — Call rings out with no answer' },
  { value: 'voicemail', label: 'voicemail — Reaches voicemail' },
  { value: 'callback_requested', label: 'callback_requested — Asks for a callback later' },
  { value: 'refused', label: 'refused — Contact declines request' },
  { value: 'do_not_call', label: 'do_not_call — Contact asks not to be called' },
];

const RUN_STATUS_TONES = {
  running: 'accent',
  waiting: 'warning',
  awaiting_approval: 'warning',
  paused: 'neutral',
  completed: 'success',
  failed: 'danger',
  cancelled: 'neutral',
  expired: 'danger',
};

const STEP_STATUS_TONES = {
  pending: 'neutral',
  running: 'accent',
  waiting: 'warning',
  succeeded: 'success',
  failed: 'danger',
  skipped: 'neutral',
};

const RUN_STATUSES = ['running', 'waiting', 'awaiting_approval', 'paused', 'completed', 'failed', 'cancelled', 'expired'];

const INPUT_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'url', label: 'URL' },
  { value: 'property', label: 'Property' },
  { value: 'contact', label: 'Contact' },
  { value: 'contacts', label: 'Multiple contacts' },
  { value: 'timeslots', label: 'Time slots' },
];

const WEEKDAYS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

const stepSvg = (d) => (
  <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

export const STEP_CATEGORIES = [
  { id: 'communicate', label: 'Communicate' },
  { id: 'flow', label: 'Wait & branching' },
  { id: 'human', label: 'Approvals & calendar' },
  { id: 'records', label: 'Records & AI' },
];

export const STEP_TYPES = [
  {
    type: 'research.find',
    category: 'records',
    label: 'Find contacts / suppliers',
    pill: 'research.find',
    description: 'Find matching local tradespeople or contacts.',
    icon: stepSvg(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>),
    defaultConfig: { trade: 'roofer', query: '{{inputs.trade}} {{inputs.location}}', count: 3 },
  },
  {
    type: 'email.send',
    category: 'communicate',
    label: 'Send email',
    pill: 'email.send',
    description: 'Send an email via Hermes or mock mail.',
    icon: stepSvg(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>),
    defaultConfig: { to: '{{contact.email}}', subject: '', body: '', commits: false },
  },
  {
    type: 'sms.send',
    category: 'communicate',
    label: 'Send SMS',
    pill: 'sms.send',
    description: 'Send a text message via Twilio or mock SMS.',
    icon: stepSvg(<path d="M4 5h16v11H8l-4 4V5Z" />),
    defaultConfig: { to: '{{contact.phone}}', body: '' },
  },
  {
    type: 'call.place',
    category: 'communicate',
    label: 'Place AI phone call',
    pill: 'Vapi · Auto-disclosure',
    description: 'Call a contact with mandatory AI disclosure and structured extraction.',
    icon: stepSvg(<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9 11a16 16 0 0 0 4 4l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2.9Z" />),
    defaultConfig: { to: '{{contact.phone}}', contactName: '{{contact.name}}', brief: '', gatherInfoOnly: true },
  },
  {
    type: 'notify',
    category: 'communicate',
    label: 'Push notification',
    pill: 'notify',
    description: 'Send a summary alert to the owner via ntfy.',
    icon: stepSvg(<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></>),
    defaultConfig: { title: '', message: '', priority: 'default' },
  },
  {
    type: 'notify',
    category: 'communicate',
    label: 'Show on Today',
    pill: 'notify',
    description: 'Put a notice on your Today page until you clear it.',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4M8 14h8" /></>),
    defaultConfig: { where: 'today', title: '', message: '' },
  },
  {
    type: 'wait.duration',
    category: 'flow',
    label: 'Wait / delay',
    pill: 'wait.duration',
    description: 'Pause execution for a number of minutes, hours, or days.',
    icon: stepSvg(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
    defaultConfig: { days: 1 },
  },
  {
    type: 'wait.event',
    category: 'flow',
    label: 'Wait for reply or event',
    pill: 'wait.event',
    description: 'Pause until an email reply, SMS reply, or call finishes, with a timeout route.',
    icon: stepSvg(<><path d="M12 6v6l4 2" /><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v5h-5" /></>),
    defaultConfig: { kind: 'email.reply', timeout: '2d' },
  },
  {
    type: 'if',
    category: 'flow',
    label: 'If condition (AI)',
    pill: 'If · AI',
    description: 'Evaluate plain-English conditions with AI and trigger calendar, property, draft, or notification actions.',
    icon: stepSvg(<><path d="M12 3l2.2 5.3L20 10l-5.3 2.2L12 18l-2.2-5.3L4 10l5.3-2.2L12 3Z" /></>),
    defaultConfig: { rules: [{ condition: 'contact agrees to a viewing', action: 'update_calendar_viewing', note: '' }], else: '' },
  },
  {
    type: 'branch',
    category: 'flow',
    label: 'Branch / condition',
    pill: 'branch',
    description: 'Route to different steps based on previous outputs or inputs.',
    icon: stepSvg(<><circle cx="6" cy="6" r="2" /><circle cx="18" cy="6" r="2" /><circle cx="18" cy="18" r="2" /><path d="M8 6h8M6 8v4a4 4 0 0 0 4 4h6" /></>),
    defaultConfig: { rules: [{ label: 'Matches condition', when: '', goto: '' }], else: '' },
  },
  {
    type: 'approval.ask',
    category: 'human',
    label: 'Ask owner approval',
    pill: '1-tap push link',
    description: 'Pause and ask the owner to approve, reject, or pick an option.',
    icon: stepSvg(<><path d="M12 2.5 4.5 5.5v4.5c0 4.1 3 7.7 7.5 9 4.5-1.3 7.5-4.9 7.5-9V5.5L12 2.5Z" /><path d="m9 12 2 2 4-4" /></>),
    defaultConfig: { title: 'Approve next action', summary: '', expiresInHours: 48, options: [] },
  },
  {
    type: 'calendar.add',
    category: 'human',
    label: 'Add calendar event',
    pill: 'calendar.add',
    description: 'Hold a tentative slot or confirm a booking on personal or work calendar.',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>),
    defaultConfig: { calendar: 'work', title: '', startAt: '', endAt: '', tentative: true },
  },
  {
    type: 'log',
    category: 'records',
    label: 'Log to record',
    pill: 'log',
    description: 'Save a note or call outcome on the attached record.',
    icon: stepSvg(<><path d="m3 11 9-7 9 7" /><path d="M5 10v10h14V10" /></>),
    defaultConfig: { entryType: 'note', text: '' },
  },
  {
    type: 'task.add',
    category: 'records',
    label: 'Add a task',
    pill: 'task.add',
    description: 'Add a task to the attached project, or to the property’s open project.',
    icon: stepSvg(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="m8 12 3 3 5-6" /></>),
    defaultConfig: { name: '', description: '', dueInDays: 7 },
  },
  {
    type: 'record.update',
    category: 'records',
    label: 'Update record properties',
    pill: 'record.update',
    description: 'Set, append, remove, copy, or transform built-in and custom properties on the record.',
    icon: stepSvg(<><path d="M4 20h4L19 9l-4-4L4 16v4Z" /><path d="m13 7 4 4" /></>),
    defaultConfig: { field: '', value: '', updates: [] },
  },
  {
    type: 'record.create',
    category: 'records',
    label: 'Create a record',
    pill: 'record.create',
    description: 'Create a linked task, project, deal, contact, company, viewing, or activity note.',
    icon: stepSvg(<><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M12 8v8M8 12h8" /></>),
    defaultConfig: { recordType: 'task', name: '', stage: '', notes: '' },
  },
  {
    type: 'record.associate',
    category: 'records',
    label: 'Associate records',
    pill: 'record.associate',
    description: 'Link a contact with the attached record (property, deal, project, or task).',
    icon: stepSvg(<><path d="M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11 4.93" /><path d="M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07L13 19.07" /></>),
    defaultConfig: { contactId: '', targetType: '', targetId: '' },
  },
  {
    type: 'webhook.send',
    category: 'flow',
    label: 'Send webhook',
    pill: 'webhook.send',
    description: 'Send a signed HTTPS POST/PUT/PATCH webhook to n8n, Zapier, Slack, or another service.',
    icon: stepSvg(<><path d="M4 12h6m4 0h6" /><circle cx="12" cy="12" r="3" /><path d="M12 4v5m0 6v5" /></>),
    defaultConfig: { url: '', method: 'POST', secretEnv: '', body: '' },
  },
  {
    type: 'file.save',
    category: 'records',
    label: 'Save files to the property',
    pill: 'file.save',
    description: 'File what was attached to a reply under the property.',
    icon: stepSvg(<><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" /><path d="M12 10v6M9 13l3 3 3-3" /></>),
    defaultConfig: { fromStep: '', tag: '' },
  },
  {
    type: 'recipe.start',
    category: 'flow',
    label: 'Add to recipe',
    pill: 'recipe.start',
    description: 'Put this record into another of your recipes.',
    icon: stepSvg(<><circle cx="12" cy="12" r="9" /><path d="m10 8 6 4-6 4V8Z" /></>),
    defaultConfig: { recipeId: '' },
  },
  {
    type: 'ai.decide',
    category: 'records',
    label: 'AI decide / compare',
    pill: 'ai.decide',
    description: 'Use NectarOS AI to compare quotes, extract fields, or evaluate rules.',
    icon: stepSvg(<path d="M12 3l2.2 5.3L20 10l-5.3 2.2L12 18l-2.2-5.3L4 10l5.3-2.2L12 3Z" />),
    defaultConfig: { prompt: '', rules: [] },
  },
];

const CANONICAL_STEP_MAP = {
  email: 'email.send',
  sms: 'sms.send',
  call: 'call.place',
  'call.outbound': 'call.place',
  'wait.delay': 'wait.duration',
  wait: 'wait.duration',
  'calendar.hold': 'calendar.add',
  'calendar.tentative': 'calendar.add',
  'calendar.book': 'calendar.add',
  'calendar.confirm': 'calendar.add',
  'property.log': 'log',
  'ai.extract': 'ai.decide',
};

function canonicalType(type) {
  return CANONICAL_STEP_MAP[type] || type;
}

function stepMeta(type) {
  const normalized = canonicalType(type);
  return STEP_TYPES.find((s) => s.type === normalized) || {
    type,
    category: 'records',
    label: type || 'Custom step',
    pill: type || 'custom',
    description: 'Custom recipe step',
    icon: stepSvg(<circle cx="12" cy="12" r="4" />),
    defaultConfig: {},
  };
}

function stepTheme(type) {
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
  if (t.startsWith('wait') || t === 'branch' || t === 'if') {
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
  if (t === 'approval.ask') {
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

function SafetyGatePill({ className, label = 'Safety gate active' }) {
  return (
    <span className={cx('chip bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20', className)}>
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5 shrink-0 text-emerald-700" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 2.5 4 5v4.5c0 3.7 2.5 6.8 6 8 3.5-1.2 6-4.3 6-8V5l-6-2.5Z" />
        <path d="m7.5 10 1.7 1.7 3.3-3.4" />
      </svg>
      {label}
    </span>
  );
}

function StepConnector({ onInsert, top = true, bottom = true, label = 'Insert step' }) {
  return (
    <div className="flex flex-col items-center">
      {top && <span className="h-3 w-px bg-line" aria-hidden="true" />}
      <IconButton icon="add" label={label} onClick={onInsert} />
      {bottom && <span className="h-3 w-px bg-line" aria-hidden="true" />}
    </div>
  );
}

function summariseTrigger(trigger) {
  if (!trigger || !trigger.kind || trigger.kind === 'manual') {
    const extras = Array.isArray(trigger?.triggers) ? trigger.triggers.length : 0;
    return extras ? `Manual start (+${extras} more)` : 'Manual start';
  }
  const extras = Array.isArray(trigger?.triggers) ? trigger.triggers.length : 0;
  const suffix = extras ? ` (+${extras} more)` : '';
  if (trigger.kind === 'schedule') return `Schedule: ${trigger.cron || '0 9 * * 1'}${suffix}`;
  if (trigger.kind === 'relativeDate') {
    const days = Number(trigger.offsetDays ?? 0);
    const dir = days < 0 ? `${Math.abs(days)} days before` : days > 0 ? `${days} days after` : 'on';
    return `Date trigger: ${dir} ${registerDates[trigger.source] || trigger.field || 'due date'}${suffix}`;
  }
  if (trigger.kind === 'inboundCall') return `Inbound call${trigger.match?.intent ? ` (${trigger.match.intent})` : ''}${suffix}`;
  if (trigger.kind === 'inboundEmail') return `Inbound email${trigger.match?.subjectContains ? ` ("${trigger.match.subjectContains}")` : ''}${suffix}`;
  if (trigger.kind === 'event') {
    const evt = eventType(trigger.event);
    const base = evt?.label || 'Choose what starts it';
    const scope = evt?.recordScoped && trigger.recordType ? ` (${trigger.recordType.replaceAll('-', ' ')})` : '';
    const rules = summariseEnrolment(trigger.enrolment);
    return `${base}${scope}${rules ? ` · ${rules}` : ''}${suffix}`;
  }
  return `${String(trigger.kind)}${suffix}`;
}

function stepRefLabel(id, steps) {
  if(id==='__end__') return 'End recipe';
  if (!id) return null;
  const found = (steps || []).find((s) => s.id === id);
  return found ? (found.name || found.label || found.id) : `${id}`;
}

function summariseStep(step, allSteps) {
  const cfg = step.config || {};
  const t = canonicalType(step.type);
  const forEachExpr = cfg.forEach || step.forEach;
  const loop = forEachExpr ? ` · Loop: ${forEachExpr}` : '';
  switch (t) {
    case 'research.find':
      return `Count: ${cfg.count || 3} · Trade: ${cfg.trade || 'contacts'} · Extract business & contact info`;
    case 'email.send':
      return `${cfg.subject ? `Subject: "${cfg.subject}" · ` : ''}To: ${cfg.to || 'recipient'}${loop}`;
    case 'sms.send':
      return `SMS to ${cfg.to || 'recipient'}${loop}`;
    case 'call.place':
      return `Call ${cfg.contactName || cfg.to || 'contact'}${cfg.brief || cfg.goal || cfg.purpose ? ` · ${String(cfg.brief || cfg.goal || cfg.purpose).slice(0, 70)}` : ''}`;
    case 'notify':
      return `${{ today: 'Show on Today', both: 'Push and Today' }[cfg.where] || 'Notify owner'}: ${cfg.title || cfg.message || 'no text yet'}`;
    case 'wait.duration': {
      const mins = Number(cfg.minutes || 0);
      const hrs = Number(cfg.hours || 0);
      const days = Number(cfg.days || 0);
      if (cfg.until) return `Wait until promised date${cfg.offsetDays ? ` + ${cfg.offsetDays}d` : ''}`;
      if (days) return `Wait ${days} day${days === 1 ? '' : 's'}`;
      if (hrs) return `Wait ${hrs} hour${hrs === 1 ? '' : 's'}`;
      if (mins) return `Wait ${mins} minute${mins === 1 ? '' : 's'}`;
      return 'Wait before continuing';
    }
    case 'wait.event': {
      const dur = cfg.timeout
        ? cfg.timeout
        : cfg.timeoutDays
          ? `${cfg.timeoutDays} day${cfg.timeoutDays === 1 ? '' : 's'}`
          : cfg.timeoutHours
            ? `${cfg.timeoutHours} hours`
            : `${cfg.timeoutMinutes || 60} mins`;
      const result = RESULT_WAITS.find((w) => w.key === cfg.kind);
      if (result) return `Wait up to ${dur} until: ${result.label.toLowerCase()}`;
      if (Number(cfg.atLeast) > 1) return `Wait up to ${dur} for ${cfg.atLeast} email replies`;
      const kind = (cfg.kind || cfg.eventKind || 'email reply').replace(/[._]/g, ' ');
      return `Condition: Wait up to ${dur} for ${kind}`;
    }
    case 'if': {
      const count = (cfg.rules || []).length;
      const firstCond = cfg.rules?.[0]?.condition || cfg.rules?.[0]?.when;
      return firstCond
        ? `If ${firstCond}${count > 1 ? ` (+${count - 1} more)` : ''}`
        : `Evaluate ${count} AI condition rule${count === 1 ? '' : 's'}`;
    }
    case 'branch': {
      const count = (cfg.rules || []).length;
      return `Check ${count} branch rule${count === 1 ? '' : 's'} and route accordingly`;
    }
    case 'approval.ask':
      return `Ask owner in Today banner & Telegram (1-tap): "${cfg.title || step.name || step.label || 'Approve'}"`;
    case 'calendar.add':
      return `${cfg.tentative === false || step.type === 'calendar.confirm' ? 'Confirm' : 'Tentative'} ${cfg.calendar || 'work'} calendar${cfg.title ? `: "${cfg.title}"` : ''}`;
    case 'log':
      return `Log ${cfg.entryType || 'note'} to the record${cfg.text ? `: "${String(cfg.text).slice(0, 60)}"` : ''}`;
    case 'task.add':
      return `Add task: ${cfg.name || 'no name yet'}${cfg.dueInDays !== '' && cfg.dueInDays != null ? ` · due in ${cfg.dueInDays} day${Number(cfg.dueInDays) === 1 ? '' : 's'}` : ''}`;
    case 'record.update': {
      const items = Array.isArray(cfg.updates) && cfg.updates.length
        ? cfg.updates
        : (cfg.field ? [{ field: cfg.field, value: cfg.value, clear: cfg.clear }] : []);
      if (!items.length) return 'Choose what to change';
      const first = items[0];
      const desc = first.clear
        ? `Clear ${String(first.field || '').replaceAll('_', ' ')}`
        : `Set ${String(first.field || '').replaceAll('_', ' ')} to ${first.value || '…'}`;
      return items.length > 1 ? `${desc} (+${items.length - 1} more)` : desc;
    }
    case 'file.save':
      return `Save attached files to the property${cfg.tag ? ` · tag: ${cfg.tag}` : ''}`;
    case 'recipe.start':
      return cfg.recipeId ? `Add this record to ${cfg.recipeName ? `“${cfg.recipeName}”` : 'another recipe'}` : 'Choose the recipe to add it to';
    case 'ai.decide':
      return `AI Evaluation · ${cfg.prompt ? String(cfg.prompt).slice(0, 75) : 'Compare, extract & summarise'}`;
    default:
      return step.name || step.label || step.type;
  }
}

function isCommitStep(step) {
  if (!step) return false;
  const t = canonicalType(step.type);
  if (step.type === 'calendar.confirm' || step.type === 'calendar.book') return true;
  if (t === 'calendar.add' && (step.config?.tentative === false || step.config?.confirmed === true)) return true;
  if (step.requiresCommit || step.config?.commits) return true;
  return false;
}

function stepTargetIds(step) {
  const cfg = step?.config || {};
  const targets = [];
  if (typeof step.next === 'string' && step.next) targets.push(step.next);
  if (step.next && typeof step.next === 'object') {
    for (const k of ['onSuccess', 'onFailure', 'onTimeout', 'onExpired', 'else', 'default']) {
      if (typeof step.next[k] === 'string' && step.next[k]) targets.push(step.next[k]);
    }
  }
  if (step.onSuccess) targets.push(step.onSuccess);
  if (step.onTimeout) targets.push(step.onTimeout);
  if (step.onExpired) targets.push(step.onExpired);
  if (step.onRejected) targets.push(step.onRejected);
  const t = canonicalType(step.type);
  if (t === 'branch' || t === 'if') {
    for (const r of cfg.rules || []) {
      const gt = r.goto || r.next || r.target;
      if (gt) targets.push(gt);
    }
    if (cfg.else) targets.push(cfg.else);
    if (cfg.defaultNext) targets.push(cfg.defaultNext);
  }
  return targets.filter(id=>id!=='__end__');
}

function validateRecipeLocally(recipe) {
  const errors = [];
  const warnings = [];
  const steps = recipe?.steps || [];
  const ids = new Set();
  const duplicateIds = new Set();

  for (const s of steps) {
    if (!s.id || !String(s.id).trim()) {
      errors.push({ message: 'Every step must have a non-empty step ID.' });
    } else if (ids.has(s.id)) {
      duplicateIds.add(s.id);
    } else {
      ids.add(s.id);
    }
  }
  for (const d of duplicateIds) {
    errors.push({ stepId: d, message: `Duplicate step ID "${d}".` });
  }

  // Check reachability from first step
  const reachable = new Set();
  if (steps.length > 0) {
    const queue = [steps[0].id];
    while (queue.length) {
      const curId = queue.shift();
      if (!curId || reachable.has(curId)) continue;
      const idx = steps.findIndex((s) => s.id === curId);
      if (idx === -1) continue;
      reachable.add(curId);
      const s = steps[idx];
      const targets = stepTargetIds(s);
      const t = canonicalType(s.type);
      if (targets.length === 0 && t !== 'branch' && idx + 1 < steps.length && s.next !== null && s.config?.end !== true) {
        targets.push(steps[idx + 1].id);
      }
      if ((t === 'if' || t === 'branch') && !s.config?.else && !s.config?.defaultNext && !s.next && idx + 1 < steps.length) {
        targets.push(steps[idx + 1].id);
      }
      for (const target of targets) {
        if (!ids.has(target)) {
          errors.push({ stepId: s.id, message: `Step "${s.name || s.label || s.id}" routes to missing step "${target}".` });
        } else if (!reachable.has(target)) {
          queue.push(target);
        }
      }
    }
  }

  for (const s of steps) {
    const t = canonicalType(s.type);
    if (s.id && !reachable.has(s.id)) {
      warnings.push({ stepId: s.id, message: `Step "${s.name || s.label || s.id}" (${s.id}) is unreachable from the start.` });
    }
    if (t === 'wait.event') {
      const cfg = s.config || {};
      if (!cfg.timeout && !cfg.timeoutMinutes && !cfg.timeoutHours && !cfg.timeoutDays) {
        errors.push({ stepId: s.id, message: `Wait step "${s.name || s.label || s.id}" must set a timeout.` });
      }
    }
    if (t === 'wait.duration') {
      const cfg = s.config || {};
      if (!cfg.minutes && !cfg.hours && !cfg.days && !cfg.until) {
        warnings.push({ stepId: s.id, message: `Delay step "${s.name || s.label || s.id}" has no duration set.` });
      }
    }
    if (s.config?.bypassSafety || s.config?.skipDisclosure || s.config?.ignoreDoNotCall) {
      errors.push({ stepId: s.id, message: `Safety bypass flags are forbidden on "${s.name || s.label || s.id}".` });
    }
  }

  let unguardedCommitStepId = null;
  for (let i = 0; i < steps.length; i++) {
    if (isCommitStep(steps[i])) {
      const hasEarlierApproval = steps.slice(0, i).some((prev) => prev.type === 'approval.ask');
      if (!hasEarlierApproval) {
        unguardedCommitStepId = steps[i].id;
        warnings.push({
          stepId: steps[i].id,
          code: 'unguarded_commit',
          message: `Commit step "${steps[i].name || steps[i].label || steps[i].id}" has no preceding approval step.`,
        });
        break;
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    unguardedCommitStepId,
  };
}

function autoFixInsertApproval(recipe, targetStepId) {
  const steps = JSON.parse(JSON.stringify(recipe.steps || []));
  const idx = targetStepId ? steps.findIndex((s) => s.id === targetStepId) : steps.findIndex(isCommitStep);
  const insertAt = idx >= 0 ? idx : steps.length;
  const existingIds = new Set(steps.map((s) => s.id));
  let n = 1;
  while (existingIds.has(`approve_${n}`)) n += 1;
  const approvalId = `approve_${n}`;
  const target = steps[insertAt];

  const approvalStep = {
    id: approvalId,
    type: 'approval.ask',
    name: target ? `Approve: ${target.name || target.label || target.id}` : 'Owner approval',
    config: {
      title: target ? `Approve ${target.name || target.label || target.id}` : 'Approve booking / commitment',
      summary: 'Review details before confirming.',
      expiresInHours: 48,
      options: [],
    },
    ...(target ? { next: { onSuccess: target.id, onFailure: null, onExpired: null } } : {}),
  };

  if (target) {
    for (const s of steps) {
      if (s.next === target.id) s.next = approvalId;
      if (s.next && typeof s.next === 'object') {
        if (s.next.onSuccess === target.id) s.next.onSuccess = approvalId;
      }
      if (s.onSuccess === target.id) s.onSuccess = approvalId;
    }
  }
  steps.splice(insertAt, 0, approvalStep);
  return { ...recipe, steps };
}

const UNNAMED = ['', 'one shot', 'untitled recipe'];
const isUnnamed = (name) => UNNAMED.includes(String(name || '').trim().toLowerCase());

/** Asks for a name. The suggestion is what the first step does, so just pressing Save is still useful. */
function askName(recipe, title = recipe.is_one_shot ? 'Name this one shot' : 'Name this recipe') {
  const first = recipe.steps?.[0];
  return promptDialog({ title, label: 'Name', value: isUnnamed(recipe.name) ? (first?.name || first?.label || '') : recipe.name,
    validate: (v) => (isUnnamed(v) ? 'Enter a name you will recognise later.' : undefined) });
}

/** Rename without opening the recipe. True when it changed. */
async function renameRecipe(recipe) {
  const name = await askName(recipe, 'Rename');
  if (!name || name.trim() === recipe.name) return false;
  await api.put(`/api/recipes/${recipe.id}`, { name: name.trim() });
  return true;
}

function blankRecipe() {
  return {
    id: null,
    slug: '',
    name: 'Untitled recipe',
    description: '',
    version: 1,
    enabled: true,
    is_example: false,
    is_one_shot: false,
    attached_record_type: null,
    attached_record_id: null,
    trigger: { kind: 'manual' },
    inputs: [],
    limits: {
      maxSpendGBP: 2,
      mayCommit: false,
      maxCallsPerRun: 5,
      maxCallMinutes: 8,
      expiresAfterDays: 14,
    },
    steps: [],
    tags: [],
  };
}

// ================================================================= RecordAttachmentField

const ATTACH_RECORD_TYPES = [
  {value:'',label:'None (general)'},
  ...Object.keys(activityTypes).map(value=>({value,label:value[0].toUpperCase()+value.slice(1).replaceAll('-',' ')})),
];

function RecordAttachmentField({ recordType, recordId, onChange, label = 'Attach to record (optional)' }) {
  const endpoint = Object.hasOwn(activityTypes,recordType) ? '/api/'+(recordType==='email'?'email':activityTypes[recordType]) : null;
  const load = useLoad(
    () => (endpoint ? api.get(endpoint, { limit: 200 }) : Promise.resolve([])),
    `attach-records:${recordType || 'none'}`,
  );
  const rows = Array.isArray(load.data) ? load.data : [];
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Select
        label={label}
        value={recordType || ''}
        onChange={(nextType) => onChange({ recordType: nextType || null, recordId: null })}
        options={ATTACH_RECORD_TYPES}
      />
      {recordType ? (
        <Select
          label="Record"
          value={recordId || ''}
          onChange={(nextId) => onChange({ recordType, recordId: nextId || null })}
          options={[
            { value: '', label: load.loading ? 'Loading…' : `Select ${recordType}…` },
            ...rows.map((r) => ({ value: r.id, label: recordOptionLabel(recordType, r) })),
          ]}
        />
      ) : (
        <div className="flex items-end pb-1 text-xs text-muted">
          Choose a record to keep calls and recipe updates together.
        </div>
      )}
      <ErrorNotice error={load.error}/>
      <ActivityButton type={recordType} id={recordId} label="Review calls and activity"/>
    </div>
  );
}

// ================================================================= StartRunModal

export function StartRunModal({ recipeId: initialRecipeId, initialInputs = {}, record, recordType: propRecordType = null, defaultDryRun = false, rerun = false, onClose, onStarted }) {
  const resolvedInitialRecordType = propRecordType || initialInputs.recordType || null;
  const resolvedInitialRecordId = record?.id || initialInputs.recordId || null;
  const history = useLoad(() => record ? api.get('/api/runs', {
    recordType: resolvedInitialRecordType, recordId: record.id, limit: 5,
  }) : Promise.resolve([]), record?.id);
  const [building, setBuilding] = useState(false);
  const recipesLoad = useLoad(() => api.get('/api/recipes'), 'start-run-recipes');
  const contactsLoad = useLoad(() => api.get('/api/contacts', { limit: 200 }).catch(() => []), 'start-run-contacts');

  const recipes = useMemo(() => (recipesLoad.data || []).filter((r) => r.is_one_shot ? r.id===initialRecipeId : initialRecipeId || r.enabled || r.is_example), [recipesLoad.data, initialRecipeId]);
  const [selectedId, setSelectedId] = useState(initialRecipeId || '');
  useEffect(() => {
    if (initialRecipeId) setSelectedId(initialRecipeId);
    else if (!selectedId && recipes.length) {
      const firstEnabled = recipes.find((r) => r.enabled) || recipes[0];
      setSelectedId(firstEnabled.id);
    }
  }, [initialRecipeId, recipes, selectedId]);

  const recipe = useMemo(() => recipes.find((r) => r.id === selectedId) || null, [recipes, selectedId]);

  const needsProperties = recipe?.inputs?.some(f => f.type === 'property');
  const propsLoad = useLoad(() => needsProperties ? api.get('/api/properties', {sort:'name', limit:200}) : Promise.resolve([]), needsProperties);
  const [editingRecipient, setEditingRecipient] = useState(false);
  const [inputs, setInputs] = useState(() => ({ ...initialInputs }));
  const [limits, setLimits] = useState({});
  const [attachRecord, setAttachRecord] = useState(() => ({
    recordType: resolvedInitialRecordType,
    recordId: resolvedInitialRecordId,
  }));
  const wantsSummary = isSequence(recipe) && recipe.inputs?.some(f=>f.key==='record_last_call');
  const callTarget = wantsSummary && attachRecord.recordId && attachRecord.recordType
    ? {type:attachRecord.recordType,id:attachRecord.recordId} : null;
  const lastCall = useLoad(()=>callTarget ? api.post('/api/agent/activity/last-call',callTarget) : Promise.resolve(null),JSON.stringify(callTarget));
  const [mockScenario, setMockScenario] = useState('booked');
  const [manualContact, setManualContact] = useState({ name: '', email: '', phone: '' });
  const [contactFilter, setContactFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!recipe) return;
    setEditingRecipient(false);
    if (!resolvedInitialRecordType && !resolvedInitialRecordId && recipe.attached_record_type) {
      setAttachRecord({
        recordType: recipe.attached_record_type,
        recordId: recipe.attached_record_id || null,
      });
    }
    const nextInputs = { ...initialInputs };
    const linked = contactsLoad.data?.find(c => c.id === initialInputs.contactId);
    const fields = sequenceFields(record || linked);
    if (wantsSummary) fields.record_last_call=lastCall.data?.summary || '';
    if (isSequence(recipe)) {
      nextInputs.name ||= initialInputs.contact_name || linked?.name || '';
      nextInputs.phone ||= linked?.phone || '';
      nextInputs.email ||= linked?.email || '';
    }
    for (const f of recipe.inputs || []) {
      if (nextInputs[f.key] === undefined) {
        if (isSequence(recipe)) nextInputs[f.key] = fields[f.key] || '';
        else if (initialInputs.recordType === 'property' && ['agentEmail','agentPhone','agentName'].includes(f.key))
          nextInputs[f.key] = linked?.[f.key.slice(5).toLowerCase()] || '';
        else if (f.type === 'contact' && linked) nextInputs[f.key] = { id:linked.id, name:linked.name, email:linked.email, phone:linked.phone };
        else if (f.type === 'property' && initialInputs.propertyId) nextInputs[f.key] = initialInputs.propertyId;
        else if (f.type === 'contacts') nextInputs[f.key] = [];
        else if (f.type === 'timeslots') nextInputs[f.key] = [{ label: 'Tomorrow 10:00–12:00' }];
        else nextInputs[f.key] = f.default ?? '';
      }
    }
    if (sequenceProblem(recipe, nextInputs)) setEditingRecipient(true);
    setInputs(nextInputs);
    const rl = recipe.limits || {};
    setLimits({
      maxSpendGBP: rl.maxSpendGBP ?? 0,
      mayCommit: Boolean(rl.mayCommit),
      maxCallsPerRun: rl.maxCallsPerRun ?? 5,
      maxCallMinutes: rl.maxCallMinutes ?? 8,
      expiresAfterDays: rl.expiresAfterDays ?? 14,
    });
  }, [recipe?.id, contactsLoad.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{
    if (wantsSummary) setInputs(current=>({...current,record_last_call:lastCall.data?.summary || ''}));
  },[wantsSummary,lastCall.data,attachRecord.recordId,attachRecord.recordType]);
  // Whatever the attached record already holds is filled in, so only what it lacks is asked for (F-504).
  const attachedKey = selectedId && attachRecord.recordType && attachRecord.recordId ? `${selectedId}:${attachRecord.recordType}:${attachRecord.recordId}` : '';
  const prefill = useLoad(() => (attachedKey ? api.post(`/api/recipes/${encodeURIComponent(selectedId)}/prefill`, { record_type: attachRecord.recordType, record_id: attachRecord.recordId }) : Promise.resolve(null)), `prefill:${attachedKey}`);
  const filledIn = useRef({});
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    if (!recipe || contactsLoad.loading || prefill.loading) return;
    const known = prefill.data?.inputs || {};
    setInputs((current) => {
      const next = { ...current };
      for (const [k, v] of Object.entries(filledIn.current)) if (next[k] === v) next[k] = '';
      const used = {};
      for (const [k, v] of Object.entries(known)) if (next[k] === undefined || next[k] === null || next[k] === '') { next[k] = v; used[k] = v; }
      filledIn.current = used;
      if (isSequence(recipe) && Object.keys(used).length && !sequenceProblem(recipe, next)) setEditingRecipient(false);
      return next;
    });
  }, [recipe?.id, contactsLoad.loading, prefill.loading, prefill.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const fromRecord = (recipe?.inputs || []).filter((f) => prefill.data?.inputs?.[f.key] !== undefined && String(inputs[f.key]) === String(prefill.data.inputs[f.key]));
  const contacts = contactsLoad.data || [];
  const properties = propsLoad.data || [];

  const tightenNum = (key, raw, fallback) => {
    const n = raw === '' ? '' : Number(raw);
    if (n === '') {
      setLimits((l) => ({ ...l, [key]: '' }));
      return;
    }
    const maxVal = recipe?.limits?.[key];
    const clamped = maxVal !== undefined && maxVal !== null ? Math.min(Number(maxVal), Math.max(0, n)) : Math.max(0, n);
    setLimits((l) => ({ ...l, [key]: Number.isFinite(clamped) ? clamped : fallback }));
  };

  const resolvedPropertyId = useMemo(() => {
    if (initialInputs.propertyId) return initialInputs.propertyId;
    if (attachRecord.recordType === 'property' && attachRecord.recordId) return attachRecord.recordId;
    const propInput = (recipe?.inputs || []).find((i) => i.type === 'property');
    if (propInput && inputs[propInput.key]) {
      const val = inputs[propInput.key];
      return typeof val === 'object' ? val.id : val;
    }
    return undefined;
  }, [initialInputs.propertyId, attachRecord, recipe, inputs]);

  const submit = async (dryRun) => {
    if (!recipe) return;
    setBusy(true);
    setError(null);
    try {
      const rl = recipe.limits || {};
      const tightenedLimits = {
        ...(limits.maxSpendGBP !== '' ? { maxSpendGBP: rl.maxSpendGBP !== undefined ? Math.min(rl.maxSpendGBP, Number(limits.maxSpendGBP)) : Number(limits.maxSpendGBP) } : {}),
        mayCommit: rl.mayCommit ? Boolean(limits.mayCommit) : false,
        ...(limits.maxCallsPerRun !== '' ? { maxCallsPerRun: rl.maxCallsPerRun !== undefined ? Math.min(rl.maxCallsPerRun, Number(limits.maxCallsPerRun)) : Number(limits.maxCallsPerRun) } : {}),
        ...(limits.maxCallMinutes !== '' ? { maxCallMinutes: rl.maxCallMinutes !== undefined ? Math.min(rl.maxCallMinutes, Number(limits.maxCallMinutes)) : Number(limits.maxCallMinutes) } : {}),
        ...(limits.expiresAfterDays !== '' ? { expiresAfterDays: rl.expiresAfterDays !== undefined ? Math.min(rl.expiresAfterDays, Number(limits.expiresAfterDays)) : Number(limits.expiresAfterDays) } : {}),
      };
      const path = dryRun ? `/api/recipes/${recipe.id}/dry-run` : `/api/recipes/${recipe.id}/runs`;
      const payload = {
        inputs,
        limits: tightenedLimits,
        ...(dryRun ? { mockScenario } : { dryRun: false, ...(rerun ? { rerun: true } : {}) }),
        ...(resolvedPropertyId ? { propertyId: resolvedPropertyId } : {}),
        ...(attachRecord.recordType && attachRecord.recordId
          ? { record_type: attachRecord.recordType, record_id: attachRecord.recordId }
          : {}),
      };
      const res = await api.post(path, payload);
      const createdRunId = res?.run?.id || res?.id;
      if (onStarted) {
        onStarted(res);
      } else if (createdRunId) {
        onClose();
        navigate(`/recipes/runs/${createdRunId}`);
      } else {
        onClose();
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const renderInputField = (f) => {
    const label = `${f.label || f.key}${f.required ? ' *' : ''}`;
    const val = inputs[f.key];
    const setVal = (v) => setInputs((prev) => ({ ...prev, [f.key]: v }));

    if (f.type === 'property') {
      return (
        <Select
          key={f.key}
          label={label}
          value={typeof val === 'object' ? val?.id || '' : val || ''}
          onChange={(v) => setVal(v)}
          options={[
            { value: '', label: 'Select a property…' },
            ...properties.map((p) => ({ value: p.id, label: [p.name, p.address, p.postcode].filter(Boolean).join(' · ') })),
          ]}
        />
      );
    }
    if (f.type === 'contact') {
      return (
        <Select
          key={f.key}
          label={label}
          value={typeof val === 'object' ? val?.id || '' : val || ''}
          onChange={(id) => {
            const c = contacts.find((x) => x.id === id);
            setVal(c ? { id: c.id, name: c.name, email: c.email, phone: c.phone } : id);
          }}
          options={[
            { value: '', label: 'Select a contact…' },
            ...contacts.map((c) => ({
              value: c.id,
              label: `${c.name}${c.trade || c.kind ? ` (${c.trade || c.kind})` : ''}${c.do_not_call ? ' [Do not call]' : ''}`,
            })),
          ]}
        />
      );
    }
    if (f.type === 'contacts') {
      const selectedList = Array.isArray(val) ? val : [];
      const selectedIds = new Set(selectedList.map((x) => (typeof x === 'object' ? x.id || x.email || x.phone : x)));
      const term = contactFilter.trim().toLowerCase();
      const filtered = contacts.filter((c) => !term || [c.name, c.company, c.kind, c.email, c.phone].some((x) => String(x || '').toLowerCase().includes(term)));
      const toggleContact = (c) => {
        if (selectedIds.has(c.id)) {
          setVal(selectedList.filter((x) => (typeof x === 'object' ? x.id : x) !== c.id));
        } else {
          setVal([...selectedList, { id: c.id, name: c.name, email: c.email, phone: c.phone, do_not_call: c.do_not_call }]);
        }
      };
      const addManual = () => {
        if (!manualContact.name.trim() && !manualContact.email.trim() && !manualContact.phone.trim()) return;
        const entry = {
          id: `manual_${Date.now()}`,
          name: manualContact.name.trim() || manualContact.email.trim() || manualContact.phone.trim(),
          email: manualContact.email.trim(),
          phone: manualContact.phone.trim(),
        };
        setVal([...selectedList, entry]);
        setManualContact({ name: '', email: '', phone: '' });
      };
      return (
        <div key={f.key} className="space-y-2 rounded-lg border border-line bg-paper/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">{label} ({selectedList.length} selected)</span>
            <Input size="sm"
              type="search"
              placeholder="Filter contacts…"
              value={contactFilter}
              onChange={(e) => setContactFilter(e.target.value)}
            />
          </div>
          <div className="panel-inset max-h-36 space-y-1 overflow-y-auto p-2">
            {filtered.length === 0 ? (
              <p className="text-xs text-muted">No saved contacts match.</p>
            ) : (
              filtered.map((c) => (
                <label key={c.id} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-paper">
                  <span className="flex items-center gap-2 min-w-0">
                    <input type="checkbox" checked={selectedIds.has(c.id)} onChange={() => toggleContact(c)} className="accent-brand" />
                    <span className="truncate font-medium text-ink">{c.name}</span>
                    <span className="truncate text-muted">{[c.kind, c.email || c.phone].filter(Boolean).join(' · ')}</span>
                  </span>
                  {c.do_not_call && <Tag tone="danger">Do not call</Tag>}
                </label>
              ))
            )}
          </div>
          {selectedList.some((x) => String(x?.id || '').startsWith('manual_')) && (
            <div className="flex flex-wrap gap-1">
              {selectedList.filter((x) => String(x?.id || '').startsWith('manual_')).map((m) => (
                <Tag key={m.id} tone="accent">
                  {m.name}
                  <IconButton icon="close" label={`Remove ${m.name}`} onClick={() => setVal(selectedList.filter((x) => x.id !== m.id))} />
                </Tag>
              ))}
            </div>
          )}
          <div className="grid gap-1.5 sm:grid-cols-4">
            <Input size="sm" placeholder="Name" value={manualContact.name} onChange={(e) => setManualContact({ ...manualContact, name: e.target.value })}  />
            <Input size="sm" placeholder="Email" value={manualContact.email} onChange={(e) => setManualContact({ ...manualContact, email: e.target.value })}  />
            <Input size="sm" placeholder="Phone" value={manualContact.phone} onChange={(e) => setManualContact({ ...manualContact, phone: e.target.value })}  />
            <Button size="sm" onClick={addManual}>Add contact</Button>
          </div>
        </div>
      );
    }
    if (f.type === 'timeslots') {
      const slots = Array.isArray(val) ? val : [];
      return (
        <div key={f.key} className="space-y-2 rounded-lg border border-line bg-paper/40 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">{label}</span>
            <Button size="sm" onClick={() => setVal([...slots, { label: '' }])}>Add slot</Button>
          </div>
          {slots.map((s, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <Input
                value={typeof s === 'string' ? s : s.label ?? ''}
                placeholder="e.g. Tue 23 Dec, 10:00–12:00"
                onChange={(e) => {
                  const next = [...slots];
                  next[idx] = { ...(typeof s === 'object' ? s : {}), label: e.target.value };
                  setVal(next);
                }}
                className="flex-1"
              />
              <Button size="sm" variant="ghost" onClick={() => setVal(slots.filter((_, j) => j !== idx))}>Remove</Button>
            </div>
          ))}
        </div>
      );
    }
    const htmlType = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'url' ? 'url' : 'text';
    return (
      <TextInput
        key={f.key}
        label={label}
        type={htmlType}
        value={val ?? ''}
        onChange={(v) => setVal(f.type === 'number' && v !== '' ? Number(v) : v)}
      />
    );
  };

  if (building) return <SequenceBuilder record={record} recordType={resolvedInitialRecordType} onClose={() => setBuilding(false)} onSaved={saved => {
    recipesLoad.setData(list => [...(list || []),saved]);
    setSelectedId(saved.id);
    setBuilding(false);
  }}/>;
  const simple = isSequence(recipe);
  const problem = sequenceProblem(recipe, inputs);
  const showFields = !simple || editingRecipient || !!problem;
  const preview = value => String(value || '').replace(/\{\{inputs\.([\w-]+)\}\}/g, (_,key) => inputs[key] || '['+key+']');
  const firstTwo = (recipe?.steps || []).slice(0, 2);

  return (
    <Modal
      open
      wide
      title={record ? 'Add recipe · ' + (record.name || record.subject || record.address || initialInputs.recordType) : recipe?.name || 'Start recipe run'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={defaultDryRun ? 'primary' : 'secondary'} onClick={() => submit(true)} disabled={busy || !recipe || !!problem || contactsLoad.loading}>
            {busy ? 'Running…' : 'Dry run'}
          </Button>
          <Button variant={defaultDryRun ? 'secondary' : 'primary'} onClick={() => submit(false)} disabled={busy || !recipe || !!problem || contactsLoad.loading}>
            {busy ? 'Starting…' : rerun ? 'Run again' : 'Run'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorNotice error={error || recipesLoad.error || propsLoad.error || history.error || lastCall.error} />
        {history.data?.length > 0 && <details>
          <summary className="text-sm">Recent runs on this record</summary>
          {history.data.map(run => <a key={run.id} className="block text-sm text-brand" href={'#/recipes/runs/'+run.id}>
            {run.recipe_name} · {run.dry_run ? 'Test · ' : ''}{run.status}
          </a>)}
        </details>}
        {(record || recipe?.is_one_shot) && <ActivityButton type={attachRecord.recordType} id={attachRecord.recordId} label="Review calls and activity"/>}
        {record && <Button variant="primary"  onClick={() => setBuilding(true)} disabled={recipesLoad.loading}>New recipe</Button>}
        {!initialRecipeId && recipes.length > 0 && (
          <Select
            label="Recipe"
            value={selectedId}
            onChange={setSelectedId}
            options={recipes.map((r) => ({ value: r.id, label: `${r.name} (v${r.version})${!r.enabled ? ' [Sample · disabled]' : ''}` }))}
          />
        )}
        {!record && recipe && !recipe.is_one_shot && (
          <div className="rounded-lg border border-line bg-paper/40 p-3">
            <RecordAttachmentField
              recordType={attachRecord.recordType}
              recordId={attachRecord.recordId}
              onChange={setAttachRecord}
              label="Attach run to record (optional)"
            />
          </div>
        )}
        {recipesLoad.loading && !recipe ? (
          <Loading />
        ) : !recipe ? (
          <Notice>No recipes found.</Notice>
        ) : (
          <>
            {simple && !showFields && <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="break-all text-sm">{inputs.name || inputs.email || inputs.phone}</strong>
              <Button size="sm" onClick={() => setEditingRecipient(true)}>Edit recipient or fields</Button>
            </div>}
            {simple && showFields && <Select label={initialInputs.recordType === 'email' ? 'Recipient · email sender' : 'Recipient'}
              value={inputs.contactId || ''} options={[{value:'', label:'Enter details below'}, ...contacts.map(c => ({value:c.id,label:c.name}))]}
              onChange={id => {
                const c = contacts.find(c => c.id === id);
                const fields = sequenceFields(c);
                setInputs(prev => {
                  const next = {...prev, contactId:id, name:c?.name || '', phone:c?.phone || '', email:c?.email || ''};
                  if (!record) for (const f of recipe.inputs) if (/^(custom|record)_/.test(f.key)) next[f.key] = fields[f.key] || '';
                  return next;
                });
              }}/>}
            {showFields && (recipe.inputs || []).length > 0 && (
              <div className="space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted">{simple ? 'Recipient and fields' : 'Inputs'}</div>
                {!simple && !changing && fromRecord.length > 0 && (
                  <div className="panel-inset flex items-start justify-between gap-3 p-3">
                    <div className="min-w-0 text-sm">
                      <div className="text-xs font-medium text-muted">From the {String(attachRecord.recordType || 'record').replaceAll(/[-_]/g, ' ')}</div>
                      <dl>{fromRecord.map((f) => <div key={f.key} className="flex flex-wrap gap-x-1.5"><dt className="text-muted">{f.label || f.key}:</dt><dd className="min-w-0 break-all">{String(inputs[f.key])}</dd></div>)}</dl>
                    </div>
                    <TextButton onClick={() => setChanging(true)}>Change</TextButton>
                  </div>
                )}
                <div className="space-y-3">
                  {recipe.inputs.filter((f) => simple || changing || !fromRecord.includes(f)).map(renderInputField)}
                </div>
              </div>
            )}

            {simple && <>
              {problem && <Notice>{problem}</Notice>}
              <ol>{recipe.steps.filter(s => s.type !== 'approval.ask').map(({id,type,config}) =>
                <TimelineStep key={id} type={type}>
                  <div className="break-words px-3 py-2">
                    <strong>{type === 'wait.event' ? 'Stop on reply within '+(config.timeoutDays || config.timeout || '2')+' day(s)' : type === 'wait.duration' ? summariseStep({type,config}, recipe.steps) : (type === 'call.place' ? 'Call ' : 'Email ') + preview(config.to)}</strong>
                    {config.subject && <p className="my-1 font-medium text-brand">{preview(config.subject)}</p>}
                    <div className="whitespace-pre-wrap text-muted">{preview(config.brief || config.body || '')}</div>
                  </div>
                </TimelineStep>)}</ol>
              <Notice>Each call and email needs approval. A dry run uses simulated providers.</Notice>
            </>}
            <SafetySummary recipe={recipe} local={validateRecipeLocally(recipe)} limits={{ ...recipe.limits, ...limits }} />
            <details><summary className="text-sm">Limits and simulation settings</summary>
            <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">Tighten-only limits</span>
                <span className="text-2xs text-muted">Can only be equal to or stricter than the recipe defaults</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <TextInput
                  label="Max spend (£)"
                  type="number"
                  min="0"
                  hint={recipe.limits?.maxSpendGBP !== undefined ? `Recipe max: £${recipe.limits.maxSpendGBP}` : undefined}
                  value={limits.maxSpendGBP ?? ''}
                  onChange={(v) => tightenNum('maxSpendGBP', v, 0)}
                />
                <TextInput
                  label="Max calls / run"
                  type="number"
                  min="0"
                  hint={recipe.limits?.maxCallsPerRun !== undefined ? `Recipe max: ${recipe.limits.maxCallsPerRun}` : undefined}
                  value={limits.maxCallsPerRun ?? ''}
                  onChange={(v) => tightenNum('maxCallsPerRun', v, 5)}
                />
                <TextInput
                  label="Max call mins"
                  type="number"
                  min="1"
                  hint={recipe.limits?.maxCallMinutes !== undefined ? `Recipe max: ${recipe.limits.maxCallMinutes}m` : undefined}
                  value={limits.maxCallMinutes ?? ''}
                  onChange={(v) => tightenNum('maxCallMinutes', v, 8)}
                />
                <TextInput
                  label="Expires after (days)"
                  type="number"
                  min="1"
                  hint={recipe.limits?.expiresAfterDays !== undefined ? `Recipe max: ${recipe.limits.expiresAfterDays}d` : undefined}
                  value={limits.expiresAfterDays ?? ''}
                  onChange={(v) => tightenNum('expiresAfterDays', v, 14)}
                />
              </div>
              <div className="pt-1">
                <Toggle
                  label="Allow commitments after approval"
                  hint={recipe.limits?.mayCommit ? 'Turn off to force read/quote-only for this run' : 'Locked off by recipe defaults'}
                  checked={Boolean(recipe.limits?.mayCommit && limits.mayCommit)}
                  onChange={(v) => {
                    if (!recipe.limits?.mayCommit) return;
                    setLimits((l) => ({ ...l, mayCommit: v }));
                  }}
                />
              </div>
            </div>

            {!simple && firstTwo.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-2xs font-semibold uppercase tracking-wide text-muted">Preview of first steps</div>
                <ol className="space-y-1.5">
                  {firstTwo.map((s, idx) => {
                    const meta = stepMeta(s.type);
                    const theme = stepTheme(s.type);
                    return (
                      <li key={s.id || idx} className="panel flex items-start gap-2.5 px-2.5 py-2 text-xs">
                        <span className={cx('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg', theme.iconBox)}>{meta.icon}</span>
                        <div className="min-w-0">
                          <div className="font-semibold text-ink">{idx + 1}. {s.label || meta.label}</div>
                          <div className="text-muted">{summariseStep(s, recipe.steps)}</div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            <div className="rounded-lg border border-brand/20 bg-brand-soft/40 p-3">
              <Select
                label="Dry-run mock scenario"
                info="Only used when clicking Dry run — runs immediately with simulated replies and calls."
                value={mockScenario}
                onChange={setMockScenario}
                options={MOCK_SCENARIOS}
              />
            </div></details>
          </>
        )}
      </div>
    </Modal>
  );
}

// ================================================================= Draft with AI Modal

function DraftWithAiModal({ attached = {}, onClose, onDrafted }) {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const examples = [
    'Email 3 roofers for a quote on 12 Sample Street, wait 2 days for replies, call anyone who has not replied, then ask me to approve the best quote.',
    '14 days before a gas safety certificate expires, email the tenant and gas engineer with proposed timeslots, hold a tentative slot, and ask me to confirm.',
    'When a guest calls the cottage number asking about check-in or Wi-Fi, reply with property notes and log the call on the property file.',
    '60 days before a fixed term ends, ask the letting agent for the current market rent and the tenant’s plans, wait 7 days, then ask me whether to renew, raise the rent or give notice.',
    'When a tenant reports a repair by email, create a maintenance task, ask 2 contractors for a price, chase after 2 days, and ask me to approve one.',
    '30 days before landlord insurance renews, email the broker for 3 quotes, wait 5 days for replies, compare them, and put the cheapest matching cover on Today for me to approve.',
  ];

  const submit = async (e) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const draft = await api.post('/api/recipes/draft-from-prompt', { prompt: prompt.trim(), record_type: attached.type || undefined, record_id: attached.id || undefined });
      onDrafted(draft?.recipe || draft);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      wide
      title="Draft recipe with AI"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" disabled={busy || !prompt.trim()} onClick={submit}>
            {busy ? 'Drafting…' : 'Generate draft'}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-3">
        <Notice tone="neutral">
          Generating a draft replaces the steps in this editor. Review before saving or running. <a className="text-brand underline" href="#/settings/ai">Choose Recipe AI Builder agent</a>
        </Notice>
        <ErrorNotice error={error} />
        <TextArea
          label="Describe what you want automated in plain English"
          rows={4}
          placeholder="e.g. Get quotes from 3 plumbers for 12 Sample Street, follow up after 48 hours, and ask for my approval before booking."
          value={prompt}
          onChange={setPrompt}
          autoFocus
        />
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted">Example prompts</div>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {examples.map((ex, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setPrompt(ex)}
                className="rounded-md border border-line bg-paper/60 px-2.5 py-1.5 text-left text-xs text-ink hover:border-brand hover:bg-surface"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}

// ================================================================= Step Picker Modal

function StepPickerModal({ recordType, onPick, onClose }) {
  const [objectFilter, setObjectFilter] = useState(recordType || '');
  const ifType = STEP_TYPES.find((s) => s.type === 'if');
  const activeObject = objectFilter || recordType || '';
  const presets = objectStepPresetsFor(activeObject);
  const objectLabel = objectLabelFor(activeObject);
  return (
    <Modal open wide title="Add step" onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      <div className="space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-paper/50 p-2.5">
          <div className="min-w-0 text-xs text-muted">
            {objectLabel
              ? `Showing actions for ${objectLabel}. Global, contact, and AI steps are always available below.`
              : 'Pick an object to see tailored actions. Global, contact, and AI steps are always available below.'}
          </div>
          <Select
            aria-label="Filter object actions"
            value={objectFilter}
            onChange={setObjectFilter}
            options={STEP_OBJECT_FILTER_OPTIONS}
            className="w-44"
          />
        </div>

        {presets.length > 0 && (
          <div className="space-y-1.5">
            <Heading size="label">Actions for {objectLabel}</Heading>
            <div className="grid gap-2 sm:grid-cols-2">
              {presets.map((p) => {
                const theme = stepTheme(p.type);
                const base = stepMeta(p.type);
                return (
                  <button
                    key={`${activeObject}:${p.label}`}
                    type="button"
                    onClick={() => onPick({ ...base, ...p, defaultConfig: { ...(base.defaultConfig || {}), ...(p.defaultConfig || {}) } })}
                    className="panel flex min-h-[52px] items-start gap-2.5 border-brand/30 p-2.5 text-left transition hover:border-brand hover:shadow-card-hover"
                  >
                    <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', theme.iconBox)}>{base.icon}</span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-ink">{p.label}</div>
                      <div className="text-xs leading-snug text-muted">{p.description}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {ifType && (
          <button
            type="button"
            onClick={() => onPick(ifType)}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-amber-300/80 bg-amber-50/70 p-3 text-left shadow-sm transition hover:border-amber-400"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white">{ifType.icon}</span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink">Quick add · If (AI Condition)</div>
                <div className="truncate text-xs text-muted">Branch on replies using AI — book viewings, file invoices, notify, or draft replies</div>
              </div>
            </div>
            <span className="chip shrink-0 bg-surface text-amber-800 ring-1 ring-amber-300">
              Insert
            </span>
          </button>
        )}
        {STEP_CATEGORIES.map((cat) => (
          <div key={cat.id} className="space-y-1.5">
            <Heading size="label">{cat.label}</Heading>
            <div className="grid gap-2 sm:grid-cols-2">
              {STEP_TYPES.filter((s) => s.category === cat.id).map((s) => {
                const theme = stepTheme(s.type);
                return (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => onPick(s)}
                    className="panel flex min-h-[52px] items-start gap-2.5 p-2.5 text-left transition hover:border-brand/50 hover:shadow-card-hover"
                  >
                    <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', theme.iconBox)}>{s.icon}</span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-ink">{s.label}</div>
                      <div className="text-xs leading-snug text-muted">{s.description}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ================================================================= Step Config Modal / Drawer

const IF_PRESETS = [
  { label: 'Agrees to viewing → Calendar', condition: 'contact agrees to a viewing', action: 'update_calendar_viewing', note: 'Book tentative viewing' },
  { label: 'Sends invoice → Attach to property', condition: 'contact sends an invoice', action: 'attach_invoice_to_property', note: 'Invoice received' },
  { label: 'Price agreed → Notify', condition: 'price agreed within budget', action: 'notify_owner', note: 'Price agreed within budget' },
  { label: 'Disagrees → Save draft reply', condition: 'contact disagrees or declines', action: 'draft_reply_to_drafts', note: 'Draft polite follow-up reply' },
];

const IF_ACTIONS = [
  { value: 'update_calendar_viewing', label: 'Update calendar viewing' },
  { value: 'attach_invoice_to_property', label: 'Attach invoice to property' },
  { value: 'notify_owner', label: 'Notify owner' },
  { value: 'draft_reply_to_drafts', label: 'Save draft reply to Drafts' },
  { value: 'custom', label: 'Route to step / custom' },
];

function IfRulesEditor({ rules = [], onChange, otherStepOptions }) {
  const list = Array.isArray(rules) ? rules : [];
  const addPreset = (p) => {
    onChange([...list, { condition: p.condition, action: p.action, note: p.note, goto: '' }]);
  };
  return (
    <div className="space-y-3 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-ink">AI-powered If conditions</span>
        <Button size="sm" onClick={() => onChange([...list, { condition: '', action: 'notify_owner', note: '', goto: '' }])}>
          Add condition
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {IF_PRESETS.map((p) => (
          <Chip key={p.label} onClick={() => addPreset(p)}>{p.label}</Chip>
        ))}
      </div>
      {list.length === 0 ? (
        <p className="text-xs text-muted">No If conditions yet. Click a preset pill above or add your own plain-English condition.</p>
      ) : (
        <div className="space-y-2">
          {list.map((r, i) => (
            <div key={i} className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-semibold uppercase tracking-wide text-muted">Rule {i + 1}</span>
                <TextButton tone="danger"
                  onClick={() => onChange(list.filter((_, j) => j !== i))}
                >
                  Remove
                </TextButton>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <TextInput
                  label="If (plain English)"
                  placeholder="e.g. contact agrees to a viewing"
                  value={r.condition ?? r.when ?? r.if ?? ''}
                  onChange={(v) => {
                    const next = [...list];
                    next[i] = { ...r, condition: v, when: undefined };
                    onChange(next);
                  }}
                />
                <Select
                  label="Then action"
                  value={r.action || 'custom'}
                  onChange={(v) => {
                    const next = [...list];
                    next[i] = { ...r, action: v };
                    onChange(next);
                  }}
                  options={IF_ACTIONS}
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <TextInput
                  label="Note / title (optional)"
                  placeholder="e.g. Viewing confirmed with agent"
                  value={r.note || ''}
                  onChange={(v) => {
                    const next = [...list];
                    next[i] = { ...r, note: v };
                    onChange(next);
                  }}
                />
                <Select
                  label="And go to step (optional)"
                  value={r.goto || r.next || ''}
                  onChange={(v) => {
                    const next = [...list];
                    next[i] = { ...r, goto: v || '', next: undefined };
                    onChange(next);
                  }}
                  options={otherStepOptions}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function StepConfigModal({ step, allSteps, inputsList, recordType, isOneShot = false, recipeId, onSave, onMove, onDuplicate, onDelete, onClose }) {
  const [form, setForm] = useState(() => {
    const copy = JSON.parse(JSON.stringify(step));
    if (!copy.name && copy.label) copy.name = copy.label;
    return copy;
  });
  const customDefs = useLoad(() => api.get('/api/field-definitions', { limit: 500 }).catch(() => []), 'recipe-custom-fields');
  const [drafting,setDrafting]=useState(false);
  const [draftError,setDraftError]=useState(null);
  const activeFieldRef = useRef({ el: null, field: null, setter: null });

  const registerFocus = (field, setter) => (e) => {
    activeFieldRef.current = { el: e.target, field, setter };
  };

  const insertToken = (token) => {
    const active = activeFieldRef.current;
    if (active?.el && active?.setter) {
      const el = active.el;
      const start = typeof el.selectionStart === 'number' ? el.selectionStart : (el.value || '').length;
      const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
      const val = String(el.value ?? '');
      const nextVal = val.slice(0, start) + token + val.slice(end);
      active.setter(nextVal);
      requestAnimationFrame(() => {
        try {
          el.focus();
          el.setSelectionRange(start + token.length, start + token.length);
        } catch { /* element may have unmounted */ }
      });
      return;
    }
    const cfg = form.config || {};
    const fallbackKey = ['body', 'message', 'text', 'brief', 'goal', 'prompt', 'summary', 'subject', 'title'].find((k) => k in cfg);
    if (fallbackKey) {
      setCfg(fallbackKey, `${cfg[fallbackKey] || ''}${token}`);
    } else {
      navigator.clipboard?.writeText(token);
    }
  };

  const setCfg = (key, val) => {
    setForm((f) => ({ ...f, config: { ...(f.config || {}), [key]: val } }));
  };

  const currentIdx = allSteps.findIndex((s) => s.id === step.id);
  const earlierSteps = currentIdx > 0 ? allSteps.slice(0, currentIdx) : [];
  const otherStepOptions = [
    { value:'__end__',label:'End recipe' },
    { value: '', label: 'Next step in recipe (or end)' },
    ...allSteps.filter((s) => s.id !== form.id).map((s) => ({ value: s.id, label: `${s.name || s.label || s.id} (${s.id})` })),
  ];

  const cfg = form.config || {};
  const canon = canonicalType(form.type);
  const meta = stepMeta(form.type);
  const nextObj = form.next && typeof form.next === 'object' ? form.next : null;

  return (
    <Modal
      open
      wide
      title={`Edit step: ${form.name || form.label || meta.label}`}
      onClose={onClose}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {onMove && (
              <>
                <Button size="sm" disabled={currentIdx <= 0} onClick={() => onMove(-1)}>Move up</Button>
                <Button size="sm" disabled={currentIdx >= allSteps.length - 1} onClick={() => onMove(1)}>Move down</Button>
              </>
            )}
            {onDuplicate && <Button size="sm" onClick={() => onDuplicate()}>Duplicate</Button>}
            {onDelete && <Button size="sm" variant="danger" onClick={() => onDelete()}>Delete step</Button>}
          </div>
          <div className="flex items-center gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!String(form.id || '').trim()}
              onClick={() => onSave(form)}
            >
              Save step
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput
            label="Step title"
            placeholder={meta.label}
            value={form.name ?? form.label ?? ''}
            onChange={(v) => setForm({ ...form, name: v, label: v })}
          />
          <Select
            label="Step type"
            value={canon}
            onChange={(v) => setForm({ ...form, type: v, config: { ...withRecordTags(stepMeta(v).defaultConfig, recordType, earlierSteps), ...(form.config || {}) } })}
            options={STEP_TYPES.filter((t) => t.defaultConfig?.where !== 'today').map((t) => ({ value: t.type, label: t.type === 'notify' ? 'Notify me' : t.label }))}
          />
          <TextInput
            label="Step ID"
            value={form.id}
            onChange={(v) => setForm({ ...form, id: v.replace(/\s+/g, '_') })}
          />
        </div>

        <TemplateVariablePicker
          recordType={recordType}
          customFields={customDefs.data || []}
          inputsList={inputsList}
          earlierSteps={earlierSteps}
          isOneShot={isOneShot}
          onInsert={insertToken}
        />

        <TextInput
          label="Repeat for each item (forEach, optional)"
          placeholder="e.g. {{steps.find.output.items}}"
          value={cfg.forEach ?? form.forEach ?? ''}
          onFocus={registerFocus('forEach', (v) => setCfg('forEach', v))}
          onChange={(v) => setForm((f) => ({ ...f, forEach: undefined, config: { ...(f.config || {}), forEach: v || undefined } }))}
        />

        {canon === 'research.find' && (
          <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
            <TextInput label="Trade / category" value={cfg.trade || ''} onFocus={registerFocus('trade', (v) => setCfg('trade', v))} onChange={(v) => setCfg('trade', v)} />
            <TextInput label="Search query" value={cfg.query || ''} onFocus={registerFocus('query', (v) => setCfg('query', v))} onChange={(v) => setCfg('query', v)} />
            <TextInput label="Count" type="number" min="1" max="20" value={cfg.count ?? 3} onChange={(v) => setCfg('count', Number(v) || 3)} />
          </div>
        )}

        {canon === 'email.send' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <SendFrom value={cfg.account} onChange={(v) => setCfg('account', v)} />
              <Select
                label="Channel"
                value={cfg.channel || 'email'}
                onChange={(v) => setCfg('channel', v)}
                options={[{ value: 'email', label: 'Email' }, { value: 'auto', label: 'Auto (email / call)' }]}
              />
              <TextInput
                label="To"
                value={cfg.to || ''}
                onFocus={registerFocus('to', (v) => setCfg('to', v))}
                onChange={(v) => setCfg('to', v)}
              />
            </div>
            <TextInput
              label="Subject"
              value={cfg.subject || ''}
              onFocus={registerFocus('subject', (v) => setCfg('subject', v))}
              onChange={(v) => setCfg('subject', v)}
            />
            <TextArea
              label="Body"
              rows={10}
              value={cfg.body || ''}
              onFocus={registerFocus('body', (v) => setCfg('body', v))}
              onChange={(v) => setCfg('body', v)}
            />
            <Button disabled={drafting || !(cfg.subject || cfg.body)} onClick={async()=>{
              setDrafting(true);setDraftError(null);
              try {
                const draft=await api.post('/api/recipes/email-template',{topic:[cfg.subject,cfg.body].join('\n')});
                setCfg('subject',draft.subject);setCfg('body',draft.body);
              } catch(e){setDraftError(e);} finally{setDrafting(false);}
            }}>{drafting?'Drafting…':'Draft email with AI'}</Button>
            <ErrorNotice error={draftError}/>
            {/^\{\{(item|contact)\.email\}\}$/.test(cfg.to || '') && !cfg.forEach && earlierSteps.some((s) => s.type === 'research.find') && <p className="text-xs text-muted">Uses each supplier from a single earlier search, or the attached contact when there is no search.</p>}
            <Toggle
              label="Commits to spend / booking (requires prior approval step)"
              checked={Boolean(cfg.commits)}
              onChange={(v) => setCfg('commits', v)}
            />
          </div>
        )}

        {canon === 'sms.send' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <TextInput
              label="To phone number"
              value={cfg.to || ''}
              onFocus={registerFocus('to', (v) => setCfg('to', v))}
              onChange={(v) => setCfg('to', v)}
            />
            <TextArea
              label="SMS text"
              rows={3}
              value={cfg.body || ''}
              onFocus={registerFocus('body', (v) => setCfg('body', v))}
              onChange={(v) => setCfg('body', v)}
            />
          </div>
        )}

        {canon === 'call.place' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <Notice tone="neutral">
              The AI identifies itself. The call outcome is logged automatically. Only insert prior call details you want shared with the recipient.
            </Notice>
            <div className="grid gap-3 sm:grid-cols-3">
              <TextInput
                label="Phone number"
                value={cfg.to || ''}
                onFocus={registerFocus('to', (v) => setCfg('to', v))}
                onChange={(v) => setCfg('to', v)}
              />
              <TextInput
                label="Contact name"
                value={cfg.contactName || ''}
                onFocus={registerFocus('contactName', (v) => setCfg('contactName', v))}
                onChange={(v) => setCfg('contactName', v)}
              />
              <TextInput
                label="Max minutes"
                type="number"
                min="1"
                value={cfg.maxMinutes ?? 6}
                onChange={(v) => setCfg('maxMinutes', v === '' ? '' : Number(v))}
              />
            </div>
            <TextArea
              label="Call brief / script & questions to ask"
              rows={7}
              value={cfg.brief ?? cfg.goal ?? cfg.purpose ?? ''}
              onFocus={registerFocus('brief', (v) => setCfg('brief', v))}
              onChange={(v) => setCfg('brief', v)}
            />
            <RefineBrief value={cfg.brief ?? cfg.goal ?? cfg.purpose ?? ''} onChange={(v) => setCfg('brief', v)} />
            <Toggle
              label="Gather info only (do not commit on call)"
              checked={cfg.gatherInfoOnly !== false}
              onChange={(v) => setCfg('gatherInfoOnly', v)}
            />
          </div>
        )}

        {canon === 'notify' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput
                label="Notification title"
                value={cfg.title || ''}
                onFocus={registerFocus('title', (v) => setCfg('title', v))}
                onChange={(v) => setCfg('title', v)}
              />
              <Select
                label="Where"
                value={cfg.where || 'push'}
                onChange={(v) => setCfg('where', v)}
                options={[
                  { value: 'push', label: 'Push notification' },
                  { value: 'today', label: 'Today page' },
                  { value: 'both', label: 'Push and Today page' },
                ]}
              />
              {cfg.where !== 'today' && <Select
                label="Priority"
                value={cfg.priority || 'default'}
                onChange={(v) => setCfg('priority', v)}
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'default', label: 'Normal' },
                  { value: 'high', label: 'High' },
                  { value: 'urgent', label: 'Urgent' },
                ]}
              />}
            </div>
            <TextArea
              label="Message"
              rows={3}
              value={cfg.message || ''}
              onFocus={registerFocus('message', (v) => setCfg('message', v))}
              onChange={(v) => setCfg('message', v)}
            />
          </div>
        )}

        {canon === 'wait.duration' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <Select
              label="Delay mode"
              value={cfg.mode || 'duration'}
              onChange={(mode) => setCfg('mode', mode)}
              options={[
                { value: 'duration', label: 'Wait a set duration' },
                { value: 'untilDate', label: 'Wait until a property date (± offset)' },
                { value: 'untilSchedule', label: 'Wait until day of week & time' },
              ]}
            />
            {(cfg.mode || 'duration') === 'duration' && (
              <div className="grid gap-3 sm:grid-cols-3">
                <TextInput label="Days" type="number" min="0" value={cfg.days ?? ''} onChange={(v) => setCfg('days', v === '' ? undefined : Number(v))} />
                <TextInput label="Hours" type="number" min="0" value={cfg.hours ?? ''} onChange={(v) => setCfg('hours', v === '' ? undefined : Number(v))} />
                <TextInput label="Minutes" type="number" min="0" value={cfg.minutes ?? ''} onChange={(v) => setCfg('minutes', v === '' ? undefined : Number(v))} />
              </div>
            )}
            {cfg.mode === 'untilDate' && (
              <div className="grid gap-3 sm:grid-cols-3">
                <TextInput label="Date field path" placeholder="e.g. fixed_term_end or custom.renewal_on" value={cfg.dateField || ''} onFocus={registerFocus('dateField', (v) => setCfg('dateField', v))} onChange={(v) => setCfg('dateField', v)} />
                <TextInput label="Offset days (− before)" type="number" value={cfg.offsetDays ?? 0} onChange={(v) => setCfg('offsetDays', Number(v) || 0)} />
                <TextInput label="Time (UK)" type="time" value={cfg.timeOfDay || '09:00'} onChange={(v) => setCfg('timeOfDay', v)} />
              </div>
            )}
            {cfg.mode === 'untilSchedule' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="Day of week" value={cfg.dayOfWeek ?? 'any'} onChange={(v) => setCfg('dayOfWeek', v === 'any' ? 'any' : Number(v))} options={DELAY_WEEKDAYS} />
                <TextInput label="Time (UK)" type="time" value={cfg.timeOfDay || '09:00'} onChange={(v) => setCfg('timeOfDay', v)} />
              </div>
            )}
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={Boolean(cfg.recheckOnWake)} onChange={(e) => setCfg('recheckOnWake', e.target.checked)} />
              Re-check record conditions before continuing after this wait
            </label>
          </div>
        )}

        {canon === 'record.create' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="Record type" value={cfg.recordType || 'task'} onChange={(v) => setCfg('recordType', v)} options={CREATABLE_RECORD_TYPES} />
              <TextInput label="Name / title / address" placeholder="e.g. Follow up {{contact.name}}" value={cfg.name || ''} onFocus={registerFocus('name', (v) => setCfg('name', v))} onChange={(v) => setCfg('name', v)} />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {['deal', 'project'].includes(cfg.recordType) && (
                <TextInput label="Stage (optional)" value={cfg.stage || ''} onChange={(v) => setCfg('stage', v)} />
              )}
              {['contact', 'company'].includes(cfg.recordType) && (
                <>
                  <TextInput label="Email" value={cfg.email || ''} onFocus={registerFocus('email', (v) => setCfg('email', v))} onChange={(v) => setCfg('email', v)} />
                  <TextInput label="Phone" value={cfg.phone || ''} onFocus={registerFocus('phone', (v) => setCfg('phone', v))} onChange={(v) => setCfg('phone', v)} />
                </>
              )}
              {cfg.recordType === 'task' && (
                <TextInput label="Due in days" type="number" min="0" value={cfg.dueInDays ?? 7} onChange={(v) => setCfg('dueInDays', v === '' ? null : Number(v))} />
              )}
            </div>
            <TextArea label="Description / notes" rows={2} value={cfg.notes || cfg.description || ''} onFocus={registerFocus('notes', (v) => setCfg('notes', v))} onChange={(v) => setCfg('notes', v)} />
          </div>
        )}

        {canon === 'record.associate' && (
          <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
            <TextInput label="Contact ID or template" placeholder="e.g. {{contact.id}}" value={cfg.contactId || ''} onFocus={registerFocus('contactId', (v) => setCfg('contactId', v))} onChange={(v) => setCfg('contactId', v)} />
            <TextInput label="Target type (optional)" placeholder={recordType || 'property'} value={cfg.targetType || ''} onChange={(v) => setCfg('targetType', v)} />
            <TextInput label="Target ID (optional)" placeholder="Defaults to attached record" value={cfg.targetId || ''} onFocus={registerFocus('targetId', (v) => setCfg('targetId', v))} onChange={(v) => setCfg('targetId', v)} />
          </div>
        )}

        {canon === 'webhook.send' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <TextInput className="sm:col-span-2" label="Public HTTPS URL" placeholder="https://example.com/webhook" value={cfg.url || ''} onFocus={registerFocus('url', (v) => setCfg('url', v))} onChange={(v) => setCfg('url', v)} />
              <Select label="Method" value={cfg.method || 'POST'} onChange={(v) => setCfg('method', v)} options={[{ value: 'POST', label: 'POST' }, { value: 'PUT', label: 'PUT' }, { value: 'PATCH', label: 'PATCH' }]} />
            </div>
            <TextInput label="Signing secret env var (optional)" placeholder="RECIPE_WEBHOOK_SECRET" hint="HMAC-SHA256 sent in X-NectarOS-Signature" value={cfg.secretEnv || ''} onChange={(v) => setCfg('secretEnv', v.toUpperCase().replace(/[^A-Z0-9_]/g, ''))} />
            <TextArea label="Payload note or JSON body (optional)" rows={3} placeholder="Leave blank to send run & record summary JSON" value={typeof cfg.body === 'string' ? cfg.body : JSON.stringify(cfg.body || '', null, 2)} onFocus={registerFocus('body', (v) => setCfg('body', v))} onChange={(v) => setCfg('body', v)} />
          </div>
        )}

        {canon === 'wait.event' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <Select
                label="Event to wait for"
                value={cfg.kind || cfg.eventKind || ''}
                onChange={(v) => setCfg('kind', v)}
                options={[
                  ...(cfg.kind || cfg.eventKind ? [] : [{ value: '', label: 'Any reply or call' }]),
                  { value: 'email.reply', label: 'Email reply' },
                  { value: 'sms.inbound', label: 'SMS reply' },
                  { value: 'call.completed', label: 'Call completed' },
                  ...RESULT_WAITS.map((w) => ({ value: w.key, label: w.label })),
                ]}
              />
              <TextInput
                label="Timeout (e.g. 2d, 48h)"
                value={cfg.timeout || (cfg.timeoutDays ? `${cfg.timeoutDays}d` : cfg.timeoutHours ? `${cfg.timeoutHours}h` : '2d')}
                onChange={(v) => setCfg('timeout', v)}
              />
              {!isResultWait(cfg.kind) && <TextInput
                label="Match threads from step ID"
                placeholder="e.g. sendEmails"
                value={cfg.matchThreadsFrom || ''}
                onChange={(v) => setCfg('matchThreadsFrom', v)}
              />}
              {(!cfg.kind || cfg.kind === 'email.reply') && <TextInput
                label="Replies needed" type="number" min="1" placeholder="1"
                info="When you emailed several people. For two quotes out of three, enter 2."
                value={cfg.atLeast ?? ''} onChange={(v) => setCfg('atLeast', v === '' ? undefined : Number(v))} />}
              {cfg.kind === 'result.certificate' && <CertificateField value={cfg.ruleKey || ''} onChange={(v) => setCfg('ruleKey', v)} />}
            </div>
            {cfg.kind === 'result.rent' && <p className="text-xs text-muted">Counts rent dated from the first of the month the recipe began, once it comes to a full month’s rent.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Route A · On event received (onSuccess)"
                value={nextObj?.onSuccess || form.onSuccess || ''}
                onChange={(v) => setForm({ ...form, next: { ...(nextObj || {}), onSuccess: v || undefined } })}
                options={otherStepOptions}
              />
              <Select
                label="Route B · On timeout (onTimeout)"
                value={nextObj?.onTimeout || form.onTimeout || ''}
                onChange={(v) => setForm({ ...form, next: { ...(nextObj || {}), onTimeout: v || undefined } })}
                options={otherStepOptions}
              />
            </div>
          </div>
        )}

        {canon === 'if' && (
          <div className="space-y-3">
            <IfRulesEditor rules={cfg.rules || []} onChange={(rules) => setCfg('rules', rules)} otherStepOptions={otherStepOptions} />
            <Select label="Otherwise (Route B fallback step)" value={cfg.else ?? cfg.defaultNext ?? ''} onChange={(v) => setCfg('else', v || '')} options={otherStepOptions} />
          </div>
        )}

        {canon === 'branch' && (
          <div className="space-y-3">
            <IfRulesEditor rules={cfg.rules || []} onChange={(rules) => setCfg('rules', rules)} otherStepOptions={otherStepOptions} />
            <Select label="Otherwise (Route B fallback step)" value={cfg.else ?? cfg.defaultNext ?? ''} onChange={(v) => setCfg('else', v || '')} options={otherStepOptions} />
          </div>
        )}

        {canon === 'approval.ask' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput
                label="Approval title"
                value={cfg.title || ''}
                onFocus={registerFocus('title', (v) => setCfg('title', v))}
                onChange={(v) => setCfg('title', v)}
              />
              <TextInput
                label="Expires after (hours)"
                type="number"
                min="1"
                value={cfg.expiresInHours ?? cfg.timeoutHours ?? 48}
                onChange={(v) => setCfg('expiresInHours', v === '' ? '' : Number(v))}
              />
            </div>
            <TextArea
              label="Summary shown to owner"
              rows={2}
              value={cfg.summary || ''}
              onFocus={registerFocus('summary', (v) => setCfg('summary', v))}
              onChange={(v) => setCfg('summary', v)}
            />
            <TextInput
              label="Choices (comma separated, optional)"
              placeholder="e.g. Option A, Option B"
              value={Array.isArray(cfg.options) ? cfg.options.map((o) => (typeof o === 'string' ? o : o.label || o.key)).join(', ') : ''}
              onChange={(v) => setCfg('options', v.split(',').map((x) => x.trim()).filter(Boolean))}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="On approved (onSuccess)"
                value={nextObj?.onSuccess || form.onSuccess || ''}
                onChange={(v) => setForm({ ...form, next: { ...(nextObj || {}), onSuccess: v || undefined } })}
                options={otherStepOptions}
              />
              <Select
                label="On rejected / expired"
                value={nextObj?.onFailure || form.onRejected || ''}
                onChange={(v) => setForm({ ...form, next: { ...(nextObj || {}), onFailure: v || undefined, onExpired: v || undefined } })}
                options={otherStepOptions}
              />
            </div>
          </div>
        )}

        {canon === 'calendar.add' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Calendar"
                value={cfg.calendar || 'work'}
                onChange={(v) => setCfg('calendar', v)}
                options={[{ value: 'personal', label: 'Personal' }, { value: 'work', label: 'Work' }]}
              />
              <TextInput
                label="Event title"
                value={cfg.title || ''}
                onFocus={registerFocus('title', (v) => setCfg('title', v))}
                onChange={(v) => setCfg('title', v)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label="Start time" value={cfg.startAt || ''} onFocus={registerFocus('startAt', (v) => setCfg('startAt', v))} onChange={(v) => setCfg('startAt', v)} />
              <TextInput label="End time" value={cfg.endAt || ''} onFocus={registerFocus('endAt', (v) => setCfg('endAt', v))} onChange={(v) => setCfg('endAt', v)} />
            </div>
            <Toggle
              label="Tentative hold (requires confirmation before syncing)"
              checked={cfg.tentative !== false}
              onChange={(v) => setCfg('tentative', v)}
            />
          </div>
        )}

        {canon === 'log' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label="Property ID (optional)" value={cfg.propertyId || ''} onFocus={registerFocus('propertyId', (v) => setCfg('propertyId', v))} onChange={(v) => setCfg('propertyId', v)} />
              <TextInput label="Entry type" value={cfg.entryType || 'note'} onChange={(v) => setCfg('entryType', v)} />
            </div>
            <p className="text-xs text-muted">Saved to the attached record on live runs. Use an earlier call step’s output to log its summary.</p>
            <TextArea label="Log text"  rows={3} value={cfg.text || ''} onFocus={registerFocus('text', (v) => setCfg('text', v))} onChange={(v) => setCfg('text', v)} />
          </div>
        )}

        {['task.add', 'record.update', 'file.save', 'recipe.start'].includes(canon) && (
          <RecordStepFields type={canon} cfg={cfg} setCfg={setCfg} recordType={recordType} recipeId={recipeId} earlierSteps={earlierSteps} registerFocus={registerFocus} />
        )}

        {canon === 'ai.decide' && (
          <div className="space-y-3">
            <div className="space-y-3 rounded-lg border border-line p-3">
              <TextArea label="AI prompt / evaluation instructions" rows={3} value={cfg.prompt || ''} onFocus={registerFocus('prompt', (v) => setCfg('prompt', v))} onChange={(v) => setCfg('prompt', v)} />
            </div>
            <IfRulesEditor rules={cfg.rules || []} onChange={(rules) => setCfg('rules', rules)} otherStepOptions={otherStepOptions} />
          </div>
        )}

        {!nextObj && canon !== 'branch' && canon !== 'if' && (
          <Select
            label="Next step (leave blank for next in list)"
            value={typeof form.next === 'string' ? form.next : ''}
            onChange={(v) => setForm({ ...form, next: v || undefined })}
            options={otherStepOptions}
          />
        )}
      </div>
    </Modal>
  );
}

// ================================================================= Recipe Editor View

function LockedRulesModal({ onClose }) {
  return (
    <Modal open wide title="Locked platform safety rules" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <p className="mb-3 text-xs text-muted">
        Mandatory safety guards enforced on every recipe run. These cannot be weakened or bypassed by any recipe configuration.
      </p>
      <ul className="space-y-1.5 text-xs">
        {LOCKED_SAFETY_RULES.map((rule, i) => (
          <li key={rule.id} className="flex items-start gap-2 rounded-lg border border-line bg-paper/60 px-3 py-2">
            <Glyph name="check" className="mt-0.5 text-emerald-700" />
            <div className="min-w-0">
              <div className="font-semibold text-ink">{i + 1}. {rule.title}</div>
              <div className="text-muted">{rule.detail}</div>
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function CertificateField({ value, onChange }) {
  const settings = useLoad(() => api.get('/api/settings'), 'certificate-rules');
  const rules = settings.data?.compliance_rules?.value || settings.data?.compliance_rules || [];
  return <Select label="Certificate" value={value} onChange={onChange}
    options={[{ value: '', label: 'The one attached, or any' }, ...(Array.isArray(rules) ? rules : []).map((r) => ({ value: r.key, label: r.label || r.key }))]} />;
}

function EventPropertyField({ value, onChange }) {
  const homes = useLoad(() => api.get('/api/properties', { sort: 'name', limit: 1000 }), 'event-properties');
  return (
    <Select label="Property" value={value} onChange={onChange}
      options={[{ value: '', label: 'Any property' }, ...(homes.data || []).map((p) => ({ value: p.id, label: p.name })),
        ...(value && homes.data && !homes.data.some((p) => p.id === value) ? [{ value, label: 'A property no longer listed' }] : [])]} />
  );
}

/** Settings for the steps that keep your own records up to date. */
function RecordStepFields({ type, cfg, setCfg, recordType, recipeId, earlierSteps, registerFocus }) {
  const recipes = useLoad(() => (type === 'recipe.start' ? api.get('/api/recipes') : Promise.resolve([])), `start-another:${type}`);
  const box = 'space-y-3 rounded-lg border border-line p-3';
  if (type === 'task.add') return (
    <div className={box}>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextInput label="Task" value={cfg.name || ''} onFocus={registerFocus('name', (v) => setCfg('name', v))} onChange={(v) => setCfg('name', v)} />
        <TextInput label="Due in days (optional)" type="number" min="0" value={cfg.dueInDays ?? ''} onChange={(v) => setCfg('dueInDays', v === '' ? '' : Number(v))} />
      </div>
      <TextArea label="Details" rows={3} value={cfg.description || ''} onFocus={registerFocus('description', (v) => setCfg('description', v))} onChange={(v) => setCfg('description', v)} />
      <p className="text-xs text-muted">It goes in the attached project, or the newest open project at the property. If there is none, a project is made for it.</p>
    </div>
  );
  if (type === 'record.update') {
    const target = cfg.related || recordType;
    const related = Object.keys(RECORD_RELATIONS[recordType] || {});
    const fields = CHANGEABLE[target] || [];
    if (!fields.length) return <Notice>Choose a record type in the recipe’s details or event trigger first: {Object.keys(CHANGEABLE).join(', ')}.</Notice>;
    const rows = Array.isArray(cfg.updates) && cfg.updates.length
      ? cfg.updates
      : [{ field: cfg.field || '', value: cfg.value || '', clear: Boolean(cfg.clear) }];
    const syncRows = (next) => {
      const first = next[0] || { field: '', value: '', clear: false };
      setCfg('updates', next);
      setCfg('field', first.field || '');
      setCfg('value', first.clear ? '' : (first.value ?? ''));
      setCfg('clear', Boolean(first.clear));
      setCfg('mode', first.mode || 'set');
      setCfg('sourceField', first.sourceField || '');
      setCfg('transform', first.transform || 'none');
      setCfg('transformValue', first.transformValue ?? '');
    };
    const updateRow = (idx, patch) => {
      const next = rows.map((row, i) => (i === idx ? { ...row, ...patch } : row));
      syncRows(next);
    };
    const stages = dealStages();
    return (
      <div className="space-y-2.5 rounded-lg border border-line p-3">
        {related.length>0 && <Select label="Record to update" value={cfg.related||''}
          options={[{value:'',label:'Attached record'},...related.map(value=>({value,label:'Linked '+value}))]}
          onChange={value=>{setCfg('related',value);syncRows([{field:'',value:'',clear:false}]);}}/>}
        {rows.map((row, idx) => {
          const isCustom = String(row.field || '').startsWith('custom.');
          const field = fields.find((f) => f.key === row.field) || (isCustom ? { key: row.field, label: row.field, type: 'text' } : null);
          const pickOptions = field?.options || (target === 'deal' && field?.key === 'stage' ? stages : null);
          const isNumTransform = ['add', 'subtract', 'multiply'].includes(row.transform);
          return (
            <div key={idx} className="space-y-2 rounded-lg border border-line bg-paper/40 p-2.5">
              <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                <Select
                  label="Property to change"
                  value={isCustom ? '__custom__' : (row.field || '')}
                  onChange={(v) => updateRow(idx, { field: v === '__custom__' ? 'custom.' : v, value: '', clear: false })}
                  options={[
                    { value: '', label: 'Choose property' },
                    ...fields.map((f) => ({ value: f.key, label: f.label })),
                    { value: '__custom__', label: 'Custom property (custom.…)' },
                  ]}
                />
                {row.clear ? (
                  <div className="pb-2 text-xs text-muted">Value will be cleared</div>
                ) : field?.type === 'boolean' ? (
                  <Select
                    label="Set value to"
                    value={row.value === '' || row.value == null ? '' : String(row.value)}
                    onChange={(v) => updateRow(idx, { value: v })}
                    options={[{ value: '', label: 'Choose' }, { value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]}
                  />
                ) : pickOptions ? (
                  <Select
                    label="Set value to"
                    value={row.value || ''}
                    onChange={(v) => updateRow(idx, { value: v })}
                    options={[{ value: '', label: 'Choose' }, ...pickOptions.map((o) => ({ value: o, label: o.replace(/^./, (c) => c.toUpperCase()) }))]}
                  />
                ) : (
                  <TextInput
                    label="Set value to"
                    type={field?.type === 'number' ? 'number' : 'text'}
                    placeholder={
                      field?.type === 'date' ? '2026-03-31, or a tag from an earlier step'
                        : field?.type === 'tags' ? 'Comma-separated tags, e.g. vip, urgent'
                          : undefined
                    }
                    value={row.value ?? ''}
                    onFocus={idx === 0 ? registerFocus('value', (v) => updateRow(0, { value: v })) : undefined}
                    onChange={(v) => updateRow(idx, { value: v })}
                  />
                )}
                {rows.length > 1 && (
                  <div className="flex justify-end pb-0.5">
                    <IconButton icon="close" label={`Remove property ${idx + 1}`} onClick={() => syncRows(rows.filter((_, i) => i !== idx))} />
                  </div>
                )}
              </div>
              {isCustom && (
                <TextInput
                  label="Custom property key"
                  placeholder="custom.my_field_key"
                  value={row.field}
                  onChange={(v) => updateRow(idx, { field: v.startsWith('custom.') ? v : `custom.${v.replace(/^custom\./, '')}` })}
                />
              )}
              {row.field && !row.clear && (
                <div className="grid gap-2 sm:grid-cols-3">
                  {field?.type === 'tags' && (
                    <Select label="Tag mode" value={row.mode || 'set'} onChange={(mode) => updateRow(idx, { mode })} options={TAG_MODES} />
                  )}
                  <TextInput label="Copy from field (optional)" placeholder="e.g. contact.company" value={row.sourceField || ''} onChange={(sourceField) => updateRow(idx, { sourceField })} />
                  <Select label="Transform (optional)" value={row.transform || 'none'} onChange={(transform) => updateRow(idx, { transform })} options={VALUE_TRANSFORMS} />
                  {isNumTransform && (
                    <TextInput label="Amount" type="number" value={row.transformValue ?? ''} onChange={(v) => updateRow(idx, { transformValue: v })} />
                  )}
                </div>
              )}
              {row.field && (
                <Toggle
                  label="Clear this property instead"
                  checked={Boolean(row.clear)}
                  onChange={(clear) => updateRow(idx, { clear, ...(clear ? { value: '' } : {}) })}
                />
              )}
            </div>
          );
        })}
        <div className="flex justify-start">
          <Button size="sm" onClick={() => syncRows([...rows, { field: '', value: '', clear: false }])}>
            Add another property
          </Button>
        </div>
      </div>
    );
  }
  if (type === 'file.save') return (
    <div className={'grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2'}>
      <Select label="Files from" value={cfg.fromStep || ''} onChange={(v) => setCfg('fromStep', v)}
        options={[{ value: '', label: 'The latest reply' }, ...earlierSteps.filter((s) => canonicalType(s.type) === 'wait.event').map((s) => ({ value: s.id, label: s.name || s.id }))]} />
      <TextInput label="Tag (optional)" placeholder="e.g. quote" value={cfg.tag || ''} onChange={(v) => setCfg('tag', v)} />
    </div>
  );
  const usable = (recipes.data || []).filter((r) => r.id !== recipeId && r.enabled && !r.is_one_shot && !r.is_example && !r.agent_key_id);
  const fits = (r) => !r.attached_record_type || !recordType || r.attached_record_type === recordType;
  const chosen = usable.find((r) => r.id === cfg.recipeId);
  const questions = (chosen?.inputs || []).filter((q) => q.required && ['text', 'textarea', 'number', 'date', 'url', 'email', 'phone', 'select', undefined, ''].includes(q.type));
  return (
    <div className={box}>
      <ErrorNotice error={recipes.error} />
      <Select label="Recipe to add it to" value={cfg.recipeId || ''}
        onChange={(v) => { setCfg('recipeId', v); setCfg('recipeName', usable.find((r) => r.id === v)?.name || ''); setCfg('inputs', {}); }}
        options={[{ value: '', label: recipes.loading ? 'Loading…' : usable.length ? 'Choose a recipe' : 'No other recipes are turned on' },
          ...[...usable].sort((a, b) => fits(b) - fits(a)).map((r) => ({ value: r.id, label: fits(r) ? r.name : `${r.name} (made for a ${r.attached_record_type.replaceAll('_', ' ')})` })),
          ...(cfg.recipeId && recipes.data && !chosen ? [{ value: cfg.recipeId, label: `${cfg.recipeName || 'The chosen recipe'} (not available)` }] : [])]} />
      {questions.map((q) => {
        const set = (v) => setCfg('inputs', { ...(cfg.inputs || {}), [q.key]: v });
        return <TextInput key={q.key} label={`${q.label || q.key} (if the record has none)`} value={cfg.inputs?.[q.key] || ''} onFocus={registerFocus(`inputs.${q.key}`, set)} onChange={set} />;
      })}
      <p className="text-xs text-muted">This record gets its own run there, and this one carries on. If it is already in that recipe, it isn’t added twice. A recipe that calls or texts someone needs its own approval step.</p>
    </div>
  );
}

function RecipeSettingsModal({ recipe, onChange, onClose }) {
  const trigger = recipe.trigger || { kind: 'manual' };
  const update = (fn) => onChange(fn);
  return (
    <Modal open wide title="Recipe details, trigger & record link" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Recipe name" value={recipe.name || ''} onChange={(v) => update((r) => ({ ...r, name: v }))} />
          <div className="flex items-end pb-1">
            <Toggle label="Recipe enabled" checked={recipe.enabled !== false} onChange={(v) => update((r) => ({ ...r, enabled: v }))} />
          </div>
        </div>
        <TextArea label="Description" rows={2} value={recipe.description || ''} onChange={(v) => update((r) => ({ ...r, description: v }))} />

        {!recipe.is_one_shot && <div className="rounded-lg border border-line bg-paper/40 p-3">
          <RecordAttachmentField
            label="Attach recipe to record (optional)"
            recordType={recipe.attached_record_type || null}
            recordId={recipe.attached_record_id || null}
            onChange={({ recordType, recordId }) => update((r) => ({
              ...r,
              attached_record_type: recordType || null,
              attached_record_id: recordId || null,
            }))}
          />
        </div>}

        <div className="space-y-2.5 rounded-lg border border-line bg-paper/50 p-3">
          <div className="text-xs font-semibold text-ink">Trigger</div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <Select
              label="Trigger type"
              value={trigger.kind || 'manual'}
              onChange={(kind) => update((r) => ({ ...r, trigger: { kind, ...(kind === 'event' ? { event: 'rent.overdue' } : {}) } }))}
              options={[
                { value: 'manual', label: 'Manual start' },
                { value: 'schedule', label: 'Schedule (cron)' },
                { value: 'relativeDate', label: 'Relative to property/tenancy date' },
                { value: 'inboundCall', label: 'Inbound call' },
                { value: 'inboundEmail', label: 'Inbound email' },
                { value: 'event', label: 'When something happens' },
              ]}
            />
            {trigger.kind === 'event' && (
              <>
                <Select
                  label="Event"
                  value={trigger.event || 'email.received'}
                  onChange={(event) => {
                    const nextEvt = eventType(event);
                    update((r) => ({
                      ...r,
                      trigger: {
                        ...trigger,
                        kind: 'event',
                        event,
                        ...(nextEvt?.recordScoped ? { recordType: trigger.recordType || 'contact' } : {}),
                      },
                    }));
                  }}
                  hint={eventType(trigger.event)?.hint}
                  options={RECIPE_EVENT_TYPES.map((e) => ({ value: e.key, label: e.label }))}
                />
                {['deal.stage_changed', 'deal.stage_progressed'].includes(trigger.event) ? (
                  <>
                    <Select
                      label="To stage (optional)"
                      value={trigger.filter?.stage || ''}
                      onChange={(stage) => update((r) => ({ ...r, trigger: { ...trigger, filter: { ...(trigger.filter || {}), stage: stage || undefined } } }))}
                      options={[{ value: '', label: 'Any stage' }, ...dealStages().map((s) => ({ value: s, label: s }))]}
                    />
                    <Select
                      label="From stage (optional)"
                      value={trigger.filter?.fromStage || ''}
                      onChange={(fromStage) => update((r) => ({ ...r, trigger: { ...trigger, filter: { ...(trigger.filter || {}), fromStage: fromStage || undefined } } }))}
                      options={[{ value: '', label: 'Any stage' }, ...dealStages().map((s) => ({ value: s, label: s }))]}
                    />
                  </>
                ) : (trigger.event !== 'freeagent.unmatched' && !eventType(trigger.event)?.recordScoped) ? (
                  <EventPropertyField value={trigger.filter?.propertyId || ''}
                    onChange={(propertyId) => update((r) => ({ ...r, trigger: { ...trigger, filter: { ...(trigger.filter || {}), propertyId: propertyId || undefined } } }))} />
                ) : null}
                {eventType(trigger.event)?.amount && (
                  <TextInput label="Only from this amount (£, optional)" type="number" min="0" value={trigger.filter?.minAmount ?? ''}
                    onChange={(v) => update((r) => ({ ...r, trigger: { ...trigger, filter: { ...(trigger.filter || {}), minAmount: v === '' ? undefined : Number(v) } } }))} />
                )}
              </>
            )}
            {trigger.kind === 'schedule' && (
              <TextInput
                label="Cron expression"
                placeholder="0 9 * * 1"
                hint="e.g. 0 9 * * 1 (Mondays 09:00 Europe/London)"
                value={trigger.cron || ''}
                onChange={(cron) => update((r) => ({ ...r, trigger: { ...trigger, cron } }))}
              />
            )}
            {trigger.kind === 'relativeDate' && (
              <>
                <TextInput
                  label="Date field"
                  placeholder="gas_safety_due"
                  value={trigger.field || ''}
                  onChange={(field) => update((r) => ({ ...r, trigger: { ...trigger, field } }))}
                />
                <TextInput
                  label="Offset days"
                  type="number"
                  hint="-30 = 30 days before"
                  value={trigger.offsetDays ?? -30}
                  onChange={(v) => update((r) => ({ ...r, trigger: { ...trigger, offsetDays: Number(v) || 0 } }))}
                />
              </>
            )}
            {trigger.kind === 'inboundCall' && (
              <TextInput
                label="Match intent / number"
                placeholder="guest_enquiry or cottageNumber"
                value={trigger.match?.intent || ''}
                onChange={(intent) => update((r) => ({ ...r, trigger: { ...trigger, match: { ...(trigger.match || {}), intent } } }))}
              />
            )}
            {trigger.kind === 'inboundEmail' && (
              <TextInput
                label="Subject contains"
                placeholder="e.g. Viewing request"
                value={trigger.match?.subjectContains || ''}
                onChange={(subjectContains) => update((r) => ({ ...r, trigger: { ...trigger, match: { ...(trigger.match || {}), subjectContains } } }))}
              />
            )}
          </div>
          {trigger.kind === 'event' && (
            <Suspense fallback={<Loading />}>
              <EventEnrolmentEditor
                trigger={trigger}
                recipeId={recipe.id || null}
                onChange={(nextTrigger) => update((r) => ({ ...r, trigger: { ...nextTrigger, ...(trigger.triggers ? { triggers: trigger.triggers } : {}) } }))}
              />
            </Suspense>
          )}
          <div className="space-y-2 border-t border-line/70 pt-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-2xs font-semibold uppercase tracking-wide text-muted">Additional enrolment triggers</div>
              <Button
                size="sm"
                onClick={() => update((r) => ({
                  ...r,
                  trigger: {
                    ...(r.trigger || { kind: 'manual' }),
                    triggers: [...(Array.isArray(r.trigger?.triggers) ? r.trigger.triggers : []), { kind: 'event', event: 'record.updated', recordType: 'contact' }],
                  },
                }))}
              >
                Add trigger
              </Button>
            </div>
            {(Array.isArray(trigger.triggers) ? trigger.triggers : []).length === 0 ? (
              <p className="text-xs text-muted">Add extra event triggers to enrol records from more than one event.</p>
            ) : (
              <div className="space-y-2">
                {trigger.triggers.map((extra, idx) => (
                  <div key={idx} className="space-y-2 rounded-lg border border-line bg-surface p-2.5">
                    <div className="flex flex-wrap items-end justify-between gap-2">
                      <Select
                        label={`Trigger ${idx + 2} event`}
                        className="min-w-[14rem] flex-1"
                        value={extra.event || 'record.updated'}
                        onChange={(event) => update((r) => {
                          const next = [...(r.trigger?.triggers || [])];
                          const nextEvt = eventType(event);
                          next[idx] = { ...extra, kind: 'event', event, ...(nextEvt?.recordScoped ? { recordType: extra.recordType || 'contact' } : {}) };
                          return { ...r, trigger: { ...r.trigger, triggers: next } };
                        })}
                        options={RECIPE_EVENT_TYPES.map((e) => ({ value: e.key, label: e.label }))}
                      />
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => update((r) => ({
                          ...r,
                          trigger: { ...r.trigger, triggers: (r.trigger?.triggers || []).filter((_, i) => i !== idx) },
                        }))}
                      >
                        Remove
                      </Button>
                    </div>
                    <Suspense fallback={<Loading />}>
                      <EventEnrolmentEditor
                        trigger={extra}
                        recipeId={recipe.id || null}
                        onChange={(nextExtra) => update((r) => {
                          const next = [...(r.trigger?.triggers || [])];
                          next[idx] = { ...nextExtra, kind: 'event' };
                          return { ...r, trigger: { ...r.trigger, triggers: next } };
                        })}
                      />
                    </Suspense>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <RecipeWorkflowSettings recipe={recipe} onChange={update} />

        <div className="space-y-2 rounded-lg border border-line p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-ink">Inputs</div>
              <div className="text-2xs text-muted">Fields prompted when someone starts this recipe</div>
            </div>
            <Button
              size="sm"
              onClick={() => update((r) => ({
                ...r,
                inputs: [...(r.inputs || []), { key: `input_${(r.inputs || []).length + 1}`, label: 'New input', type: 'text', required: false }],
              }))}
            >
              Add input
            </Button>
          </div>
          {(recipe.inputs || []).length === 0 ? (
            <p className="text-xs text-muted">No inputs defined yet. Add inputs for properties, contacts, budgets, or timeslots.</p>
          ) : (
            <div className="space-y-2">
              {recipe.inputs.map((inp, idx) => (
                <div key={idx} className="grid items-end gap-2 rounded-lg border border-line bg-paper/40 p-2.5 sm:grid-cols-12">
                  <TextInput
                    className="sm:col-span-3"
                    label="Key"
                    value={inp.key}
                    onChange={(key) => update((r) => {
                      const next = [...r.inputs];
                      next[idx] = { ...inp, key: key.replace(/[^a-zA-Z0-9_]/g, '') };
                      return { ...r, inputs: next };
                    })}
                  />
                  <TextInput
                    className="sm:col-span-4"
                    label="Label"
                    value={inp.label}
                    onChange={(label) => update((r) => {
                      const next = [...r.inputs];
                      next[idx] = { ...inp, label };
                      return { ...r, inputs: next };
                    })}
                  />
                  <Select
                    className="sm:col-span-3"
                    label="Type"
                    value={inp.type || 'text'}
                    onChange={(type) => update((r) => {
                      const next = [...r.inputs];
                      next[idx] = { ...inp, type };
                      return { ...r, inputs: next };
                    })}
                    options={INPUT_TYPES}
                  />
                  <div className="flex items-center justify-between gap-2 pb-0.5 sm:col-span-2">
                    <label className="flex min-h-[32px] cursor-pointer items-center gap-1.5 text-xs text-ink sm:min-h-0">
                      <input
                        type="checkbox"
                        checked={Boolean(inp.required)}
                        onChange={(e) => update((r) => {
                          const next = [...r.inputs];
                          next[idx] = { ...inp, required: e.target.checked };
                          return { ...r, inputs: next };
                        })}
                        className="h-4 w-4 accent-brand"
                      />
                      Req
                    </label>
                    <TextButton tone="danger" aria-label={`Remove input ${inp.label}`} onClick={() => update((r) => ({ ...r, inputs: r.inputs.filter((_, j) => j !== idx) }))}>Remove</TextButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function RecipeLimitsModal({ recipe, onChange, onClose }) {
  const limits = recipe.limits || {};
  const callHours = limits.callHours || { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] };
  const update = (fn) => onChange(fn);
  return (
    <Modal open title="Budget & schedule guards" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      <div className="space-y-3">
        <div className="grid gap-2.5 sm:grid-cols-2">
          <TextInput
            label="Max spend (£ / run)"
            type="number"
            min="0"
            value={limits.maxSpendGBP ?? 0}
            onChange={(v) => update((r) => ({ ...r, limits: { ...(r.limits || {}), maxSpendGBP: Number(v) || 0 } }))}
          />
          <TextInput
            label="Max calls per run"
            type="number"
            min="0"
            value={limits.maxCallsPerRun ?? 5}
            onChange={(v) => update((r) => ({ ...r, limits: { ...(r.limits || {}), maxCallsPerRun: Number(v) || 0 } }))}
          />
          <TextInput
            label="Max call minutes"
            type="number"
            min="1"
            value={limits.maxCallMinutes ?? 8}
            onChange={(v) => update((r) => ({ ...r, limits: { ...(r.limits || {}), maxCallMinutes: Number(v) || 1 } }))}
          />
          <TextInput
            label="Expires after (days)"
            type="number"
            min="1"
            value={limits.expiresAfterDays ?? 14}
            onChange={(v) => update((r) => ({ ...r, limits: { ...(r.limits || {}), expiresAfterDays: Number(v) || 1 } }))}
          />
        </div>
        <Toggle
          label="May commit (book slots or accept quotes after approval)"
          checked={Boolean(limits.mayCommit)}
          onChange={(mayCommit) => update((r) => ({ ...r, limits: { ...(r.limits || {}), mayCommit } }))}
        />
        <div className="space-y-2 rounded-lg border border-line bg-paper/50 p-2.5">
          <Toggle
            label="Use the call hours in Settings"
            info="Turn this off to keep this recipe to shorter hours. A call must then fit both."
            checked={!limits.callHours}
            onChange={(on) => update((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: on ? undefined : callHours } }))}
          />
          {limits.callHours && <><div className="grid gap-2.5 sm:grid-cols-2">
            <TextInput
              label="Start"
              type="time"
              value={callHours.start || '09:00'}
              onChange={(start) => update((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, start } } }))}
            />
            <TextInput
              label="End"
              type="time"
              value={callHours.end || '18:00'}
              onChange={(end) => update((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, end } } }))}
            />
          </div>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {WEEKDAYS.map((d) => {
              const on = (callHours.days || []).includes(d.value);
              return (
                <Chip active={on}
                  key={d.value}
                  onClick={() => {
                    const cur = callHours.days || [];
                    const nextDays = on ? cur.filter((x) => x !== d.value) : [...cur, d.value];
                    update((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, days: nextDays } } }));
                  }}
                >
                  {d.label}
                </Chip>
              );
            })}
          </div></>}
        </div>
      </div>
    </Modal>
  );
}

function estimateRecipeCost(steps) {
  let total = 0;
  for (const s of steps || []) {
    const t = canonicalType(s.type);
    const mult = (s.forEach || s.config?.forEach) ? 3 : 1;
    if (t === 'call.place') total += 1.2 * mult;
    else if (t === 'sms.send') total += 0.08 * mult;
    else if (t === 'research.find') total += 0.15;
    else if (t === 'ai.decide' || t === 'if') total += 0.1;
    else if (t === 'email.send') total += 0.02 * mult;
  }
  return Math.max(0.1, Number(total.toFixed(2)));
}

function stepRoutesForCard(step, allSteps) {
  const cfg = step?.config || {};
  const t = canonicalType(step?.type);
  const nextObj = step?.next && typeof step.next === 'object' ? step.next : null;
  const routes = [];
  if (t === 'wait.event') {
    const ok = nextObj?.onSuccess || step.onSuccess;
    const to = nextObj?.onTimeout || step.onTimeout;
    routes.push({
      badge: 'Route A', target:ok||undefined,
      tone: 'emerald',
      text: `${isResultWait(cfg.kind) ? 'It happens' : cfg.kind === 'call.completed' ? 'Call finished' : 'Reply received'} → ${ok ? stepRefLabel(ok, allSteps) : 'Next step'}`,
    });
    routes.push({
      badge: 'Route B', target:to||'__end__',
      tone: 'amber',
      text: `${isResultWait(cfg.kind) || cfg.kind === 'call.completed' ? 'Not by the deadline' : 'No reply'} → ${to ? stepRefLabel(to, allSteps) : 'End'}`,
    });
  } else if (t === 'if' || t === 'branch') {
    const rules = Array.isArray(cfg.rules) ? cfg.rules : [];
    rules.forEach((r, idx) => {
      const cond = r.condition || r.label || (r.field ? `${r.field} ${r.op || '=='} ${r.value ?? ''}` : r.when) || `Rule ${idx + 1}`;
      const target = r.goto || r.next || r.target;
      const actLabel = r.action ? r.action.replace(/_/g, ' ') : null;
      const dest = target ? stepRefLabel(target, allSteps) : (actLabel || 'Next step');
      routes.push({
        badge: `Route ${String.fromCharCode(65 + idx)}`,
        tone: idx === 0 ? 'emerald' : 'amber',
        target:target||undefined, text: `${cond} → ${dest}`,
      });
    });
    const fallback = cfg.else || cfg.defaultNext || nextObj?.else || nextObj?.default;
    if (fallback || rules.length <= 1) {
      routes.push({
        badge: `Route ${String.fromCharCode(65 + Math.max(1, rules.length))}`,
        tone: 'amber',
        target:fallback||undefined, text: `Otherwise → ${fallback ? stepRefLabel(fallback, allSteps) : 'Next step'}`,
      });
    }
  } else if (t === 'approval.ask') {
    const ok = nextObj?.onSuccess || step.onSuccess;
    const fail = nextObj?.onFailure || nextObj?.onExpired || step.onRejected || step.onExpired;
    if (ok || fail) {
      routes.push({
        badge: 'Route A', target:ok||undefined,
        tone: 'emerald',
        text: `Approved → ${ok ? stepRefLabel(ok, allSteps) : 'Continue'}`,
      });
      routes.push({
        badge: 'Route B',
        tone: 'amber',
        target:fail||'__end__', text: `Declined → ${fail ? stepRefLabel(fail, allSteps) : 'Stop'}`,
      });
    }
  }
  return routes;
}

function RecipeQuickSearch({ currentId }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open || loaded) return;
    api.get('/api/recipes').then((rows) => {
      setAll(Array.isArray(rows) ? rows : []);
      setLoaded(true);
    }).catch(() => {});
  }, [open, loaded]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const term = query.trim().toLowerCase();
  const matches = all
    .filter((r) => !term || String(r.name || '').toLowerCase().includes(term) || String(r.description || '').toLowerCase().includes(term))
    .slice(0, 8);

  return (
    <div ref={wrapRef} className="relative hidden md:block">
      <div className="flex h-8 w-full items-center gap-1.5 rounded-lg border border-line bg-paper/70 px-2.5 text-xs focus-within:border-brand focus-within:bg-surface focus-within:ring-2 focus-within:ring-brand-soft sm:w-52">
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <Input look="bare"
          type="search"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          placeholder="Search recipes…"
          aria-label="Search recipes"
          className="w-full bg-transparent text-xs text-ink placeholder:text-muted focus:outline-none"
        />
      </div>
      {open && (
        <div className="panel-pop absolute left-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-2rem)] p-1.5">
          {matches.length === 0 ? (
            <div className="px-2.5 py-2 text-xs text-muted">{loaded ? 'No matching recipes.' : 'Loading recipes…'}</div>
          ) : (
            matches.map((r) => (
              <a
                key={r.id}
                href={`#/recipes/${encodeURIComponent(r.id)}`}
                onClick={() => { setOpen(false); setQuery(''); }}
                className={cx(
                  'flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition hover:bg-paper',
                  r.id === currentId ? 'bg-brand-soft/60 font-semibold text-brand' : 'text-ink',
                )}
              >
                <span className="truncate">{r.name || 'Untitled recipe'}</span>
                <span className="shrink-0 text-2xs text-muted">{r.is_example ? 'Sample' : `v${r.version || 1}`}</span>
              </a>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function RecipeEditorView({ recipeId, initialDraft, onSaved, onOpenRun }) {
  const isNew = !recipeId || recipeId === 'new';
  const [focus,setFocus]=useState(null);
  const [draftOpen,setDraftOpen]=useState(()=>isNew && hashQuery().draft==='ai');
  const load = useLoad(
    () => (isNew ? Promise.resolve(initialDraft || blankRecipe()) : api.get(`/api/recipes/${recipeId}`)),
    `${recipeId || 'new'}:${initialDraft ? 'draft' : 'std'}`,
  );

  const settingsLoad = useLoad(() => api.get('/api/settings/limits').catch(() => ({})), 'recipe-limits');
  // A one shot runs once: afterwards the button carries it on through new steps, or runs it again.
  const oneShotRun = useLoad(async () => {
    if (isNew) return null;
    const last = (await api.get('/api/runs', { recipeId, limit: 20 })).find((r) => !r.dry_run);
    return last ? api.get(`/api/runs/${last.id}`) : null;
  }, `one-shot-run:${recipeId}`);
  const [recipe, setRecipe] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');
  const [validation, setValidation] = useState(null);
  const [pickerIndex, setPickerIndex] = useState(null);
  const [editingStepIdx, setEditingStepIdx] = useState(null);
  const [runTarget, setRunTarget] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [enrolling, setEnrolling] = useState(null);
  const [viewTab, setViewTab] = useState(() => {
    const t = hashQuery().tab;
    return t === 'history' || t === 'errors' ? t : 'steps';
  });
  const [historyCounts, setHistoryCounts] = useState(null);
  const metricsLoad = useLoad(
    () => (recipe?.id && viewTab === 'metrics' ? api.get(`/api/recipes/${encodeURIComponent(recipe.id)}/metrics`).catch(() => null) : Promise.resolve(null)),
    `recipe-metrics:${recipe?.id || 'new'}:${viewTab}`,
  );
  useEffect(() => {
    const onHash = () => {
      const t = hashQuery().tab;
      if (t === 'history' || t === 'errors' || t === 'steps') setViewTab(t);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useLoad(
    async () => {
      if (isNew || viewTab !== 'steps') return null;
      const data = await api.get(`/api/recipes/${encodeURIComponent(recipeId)}/history`, { include_dry_run: 'false', counts_only: 'true' });
      if (data?.counts) setHistoryCounts(data.counts);
      return data;
    },
    `recipe-history-counts:${recipeId}:${viewTab === 'steps'}`,
  );

  useEffect(() => {
    if (load.data) {
      setRecipe(JSON.parse(JSON.stringify(load.data)));
      setDirty(Boolean(initialDraft && isNew));
    }
  }, [load.data, initialDraft, isNew]);

  const updateRecipe = (fn) => {
    setRecipe((prev) => (typeof fn === 'function' ? fn(prev) : { ...prev, ...fn }));
    setDirty(true);
    setSavedMsg('');
  };

  useEffect(() => {
    if (!recipe) return undefined;
    const local = validateRecipeLocally(recipe);
    setValidation(local);
    if (!recipe.id) return undefined;
    let live = true;
    const t = setTimeout(() => {
      api.post(`/api/recipes/${recipe.id}/validate`, { recipe })
        .then((res) => {
          if (!live || !res) return;
          setValidation(mergeChecks(res, local));
        })
        .catch(() => {
          if (live) setValidation(local);
        });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [recipe]);

  const save = async (launch=false) => {
    if (!recipe) return null;
    if(recipe.is_one_shot && (!recipe.attached_record_type || !recipe.attached_record_id)) {
      setError(new Error('Choose one target before saving.'));return null;
    }
    let toSave = recipe;
    if (isUnnamed(recipe.name)) {
      const name = await askName(recipe);
      if (!name) return null;
      toSave = { ...recipe, name: name.trim() };
      setRecipe(toSave);
    }
    setBusy(true);
    setError(null);
    setSavedMsg('');
    try {
      const saved = recipe.id
        ? await api.put(`/api/recipes/${recipe.id}`, toSave)
        : await api.post('/api/recipes', toSave);
      setRecipe(saved);
      setDirty(false);
      setSavedMsg(`Saved v${saved.version}`);
      if(launch!==true) onSaved?.(saved);
      return saved;
    } catch (e) {
      setError(e);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const launchRunModal = async (dryRunMode, rerun = false) => {
    let targetId = recipe?.id;
    if (!targetId || dirty) {
      const saved = await save(true);
      if (!saved?.id) return;
      targetId = saved.id;
    }
    setRunTarget({ id: targetId, defaultDryRun: dryRunMode, rerun: !dryRunMode && rerun });
  };

  const openEnrol = async () => {
    const saved = recipe?.id && !dirty ? recipe : await save(true);
    if (saved?.id) setEnrolling(saved);
  };

  const lastRun = recipe?.is_one_shot ? oneShotRun.data : null;
  const lastStatus = lastRun?.run?.status;
  const stillGoing = Boolean(lastRun && !RUN_FINISHED.includes(lastStatus));
  const newSteps = lastRun && ['completed', 'failed'].includes(lastStatus) ? stepsToContinue(recipe.steps, lastRun.recipe?.steps) : [];

  const continueRun = async () => {
    if (dirty && !(await save(true))) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/runs/${lastRun.run.id}/continue`, {});
      onOpenRun(lastRun.run.id);
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };

  const insertStepAt = (idx, stepDef) => {
    const existingIds = new Set((recipe.steps || []).map((s) => s.id));
    const base = stepDef.type.split('.')[0];
    let n = 1;
    while (existingIds.has(`${base}_${n}`)) n += 1;
    const newStep = {
      id: `${base}_${n}`,
      type: stepDef.type,
      name: stepDef.label,
      label: stepDef.label,
      config: withRecordTags(JSON.parse(JSON.stringify(stepDef.defaultConfig || {})), recipe.attached_record_type, (recipe.steps || []).slice(0, idx)),
    };
    updateRecipe((prev) => {
      const steps = [...(prev.steps || [])];
      steps.splice(idx, 0, newStep);
      return { ...prev, steps };
    });
    setPickerIndex(null);
    setEditingStepIdx(idx);
  };

  const moveStep = (idx, dir) => {
    const j = idx + dir;
    if (j < 0 || j >= (recipe.steps || []).length) return;
    updateRecipe((prev) => {
      const steps = [...prev.steps];
      [steps[idx], steps[j]] = [steps[j], steps[idx]];
      return { ...prev, steps };
    });
  };

  const duplicateStep = (idx) => {
    const src = recipe.steps?.[idx];
    if (!src) return;
    const existingIds = new Set((recipe.steps || []).map((s) => s.id));
    let n = 2;
    while (existingIds.has(`${src.id}_copy${n}`)) n += 1;
    const copy = JSON.parse(JSON.stringify(src));
    copy.id = `${src.id}_copy${n}`;
    copy.name = `${src.name || src.label || src.id} (copy)`;
    copy.label = copy.name;
    updateRecipe((prev) => {
      const steps = [...(prev.steps || [])];
      steps.splice(idx + 1, 0, copy);
      return { ...prev, steps };
    });
    setEditingStepIdx(idx + 1);
  };

  const deleteStep = async (idx) => {
    const s = recipe.steps[idx];
    if (!(await confirmDialog({
      title: 'Delete step',
      message: `Remove step "${s.name || s.label || s.id}"?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    updateRecipe((prev) => ({ ...prev, steps: prev.steps.filter((_, j) => j !== idx) }));
  };

  const exportRecipeJson = () => {
    const blob = new Blob([JSON.stringify(recipe, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${recipe.slug || recipe.id || 'recipe'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const deleteWholeRecipe = async () => {
    if (!recipe?.id) {
      navigate('/recipes');
      return;
    }
    if (!(await confirmDialog({
      title: 'Delete recipe',
      message: `Delete "${recipe.name}"? Existing run histories remain in the audit log.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setBusy(true);
    try {
      await api.del(`/api/recipes/${recipe.id}`);
      navigate('/recipes');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (load.loading && !recipe) return <Loading />;
  if (load.error && !recipe) return <ErrorNotice error={load.error} onRetry={load.reload} />;
  if (!recipe) return null;

  const steps = recipe.steps || [];
  const visible = new Set();
  const source = steps.findIndex(s=>s.id===focus?.id);
  if(source>=0) {
    const route = stepRoutesForCard(steps[source],steps)[focus.index];
    const pending = [route?.target ?? steps[source+1]?.id];
    while(pending.length) {
      const id=pending.pop();
      const index=steps.findIndex(s=>s.id===id);
      if(index<0 || visible.has(id)) continue;
      visible.add(id);
      const node=steps[index];
      pending.push(...stepTargetIds(node));
      if(node.next!==null && !node.config?.end && typeof node.next!=='string' &&
          node.next?.onSuccess===undefined && !node.config?.else && !node.config?.defaultNext) pending.push(steps[index+1]?.id);
    }
  }
  const trigger = recipe.trigger || { kind: 'manual' };
  const limits = recipe.limits || {};
  const estCost = estimateRecipeCost(steps);
  const maxSpend = Number(limits.maxSpendGBP || 0);
  const estPct = maxSpend > 0 ? Math.min(100, Math.max(8, Math.round((estCost / maxSpend) * 100))) : 18;
  const errCount = validation?.errors?.length || 0;
  const warnCount = validation?.warnings?.length || 0;

  return (
    <div className="space-y-3 pb-20">
      {/* Mockup Top Bar */}
      <div className="panel flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:px-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <a href={recipe.is_one_shot ? '#/recipes/one-shots' : '#/recipes'} className="text-xs font-medium text-muted hover:text-brand">{recipe.is_one_shot ? 'One-shots' : 'Recipes'}</a>
          <span className="text-xs text-muted">/</span>
          <Input size="sm" aria-label="Name" placeholder={recipe.is_one_shot ? 'Name this one shot' : 'Name this recipe'} maxLength={160}
            value={isUnnamed(recipe.name) ? '' : recipe.name} onChange={(e) => updateRecipe({ name: e.target.value })} className="w-56 max-w-full font-semibold sm:w-72" />
          <span className="text-xs text-muted">v{recipe.version || 1}</span>
          <span className={cx(
            'chip ring-1 ring-inset',
            dirty
              ? 'bg-amber-50 text-amber-800 ring-amber-500/20'
              : recipe.enabled !== false
                ? 'bg-paper text-ink ring-line'
                : 'bg-paper text-muted ring-line',
          )}>
            {dirty ? `Draft v${recipe.version || 1}` : recipe.enabled !== false ? 'Active' : 'Disabled'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <RecipeQuickSearch currentId={recipe.id} />
          <SafetyGatePill />
          {isNew && <Button size="sm" onClick={()=>setDraftOpen(true)}>Build sequence with AI</Button>}
          <Button size="sm" disabled={busy} onClick={() => launchRunModal(true)}>
            Dry run
          </Button>
          {newSteps.length > 0 && <Button size="sm" disabled={busy} onClick={() => launchRunModal(false, true)}>Run all again</Button>}
          <Button size="sm" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : savedMsg && !dirty ? savedMsg : dirty ? 'Save*' : 'Save'}
          </Button>
          {!recipe.is_one_shot && <Button size="sm" disabled={busy} onClick={openEnrol}>Enrol</Button>}
          {recipe.is_one_shot ? (
            <Button
              size="sm" variant="primary"
              disabled={busy}
              onClick={stillGoing ? () => onOpenRun(lastRun.run.id) : newSteps.length ? continueRun : () => launchRunModal(false, Boolean(lastRun))}
              title={newSteps.length ? `Run the ${newSteps.length === 1 ? 'step' : `${newSteps.length} steps`} added since the last run` : undefined}
            >
              {stillGoing ? 'View run' : newSteps.length ? 'Continue' : lastRun ? 'Run again' : 'Run'}
            </Button>
          ) : (
            <Button
              size="sm"
              variant={recipe.enabled !== false ? 'secondary' : 'primary'}
              disabled={busy}
              onClick={async () => {
                const nextEnabled = recipe.enabled === false;
                updateRecipe((r) => ({ ...r, enabled: nextEnabled }));
                if (recipe.id) {
                  try {
                    await api.put(`/api/recipes/${recipe.id}`, { ...recipe, enabled: nextEnabled });
                  } catch (e) {
                    updateRecipe((r) => ({ ...r, enabled: !nextEnabled }));
                    setError(e);
                  }
                }
              }}
            >
              {recipe.enabled !== false ? 'Turn off' : 'Turn on'}
            </Button>
          )}
          <ActionsMenu icon="more" label="Recipe actions" items={[
            !recipe.is_one_shot && { label: stillGoing ? 'View run' : lastRun ? 'Run again' : 'Run now', onClick: stillGoing ? () => onOpenRun(lastRun.run.id) : () => launchRunModal(false, Boolean(lastRun)) },
            { label: 'Details, trigger and record', onClick: () => setSettingsOpen(true) },
            { label: 'Budget and schedule limits', onClick: () => setLimitsOpen(true) },
            recipe.id && { label: 'Duplicate', onClick: () => setDuplicating(true) },
            { label: 'Export JSON', onClick: exportRecipeJson },
            'divider',
            { label: 'Delete recipe', danger: true, onClick: deleteWholeRecipe },
          ]} />
        </div>
      </div>

      <ErrorNotice error={error} />

      <div className="flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar">
        <Segmented
          value={viewTab}
          onChange={setViewTab}
          options={[
            { value: 'steps', label: 'Steps' },
            { value: 'metrics', label: 'Metrics' },
            { value: 'versions', label: 'Versions' },
            { value: 'history', label: historyCounts?.actions ? `History (${historyCounts.actions})` : 'History' },
            { value: 'errors', label: historyCounts?.totalErrors ? `Errors (${historyCounts.totalErrors})` : 'Errors' },
          ]}
        />
        {historyCounts?.blocked > 0 && viewTab !== 'errors' && (
          <Tag tone="danger">{historyCounts.blocked} blocked</Tag>
        )}
      </div>

      {viewTab === 'versions' && recipe?.id ? (
        <RecipeVersionsPanel
          recipeId={recipe.id}
          currentVersion={recipe.version || 1}
          onRestored={(updated) => updateRecipe(() => updated)}
        />
      ) : (viewTab === 'history' || viewTab === 'errors') ? (
        <Suspense fallback={<Loading />}>
          <RecipeHistoryPanel
            recipeId={recipe.id}
            mode={viewTab}
            onOpenRun={onOpenRun}
            onCountsChange={setHistoryCounts}
          />
        </Suspense>
      ) : (
      <>
      {viewTab === 'metrics' && recipe?.id && (
        <RecipeMetricsBar recipeId={recipe.id} metrics={metricsLoad.data} onTransferred={metricsLoad.reload} />
      )}
      {recipe.is_one_shot && <Card title="One shot" info="Pick one record. Test it as often as you like, then run it. Afterwards you can add steps at the bottom and press Continue, or run it all again.">
        <RecordAttachmentField label="Target type" recordType={recipe.attached_record_type} recordId={recipe.attached_record_id}
          onChange={({recordType,recordId})=>updateRecipe({attached_record_type:recordType,attached_record_id:recordId})}/>
      </Card>}
      {/* 2-Column Builder + Safety Limits */}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Left Pane: Automation Recipe Builder */}
        <div className="panel p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Heading as="h2">Steps</Heading>
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip onClick={() => setSettingsOpen(true)}>{summariseTrigger(trigger)}</Chip>
              {recipe.attached_record_type && (
                <Chip active onClick={() => setSettingsOpen(true)}>Linked: {recipe.attached_record_type}</Chip>
              )}
              <Chip onClick={() => setSettingsOpen(true)}>{(recipe.inputs || []).length} input{(recipe.inputs || []).length === 1 ? '' : 's'}</Chip>
            </div>
          </div>

          {validation && (errCount > 0 || warnCount > 0) && (
            <div className={cx(
              'mb-3 rounded-lg border px-3 py-2 text-xs',
              errCount > 0 ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-amber-200 bg-amber-50 text-amber-900',
            )}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  {errCount > 0 ? `${errCount} validation error${errCount === 1 ? '' : 's'}` : `${warnCount} safety warning${warnCount === 1 ? '' : 's'}`}
                </span>
                {validation.unguardedCommitStepId && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => updateRecipe((r) => autoFixInsertApproval(r, validation.unguardedCommitStepId))}
                  >
                    Auto-fix: insert approval
                  </Button>
                )}
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {validation.errors.map((e, i) => <li key={`e-${i}`}>{e.message}</li>)}
                {validation.warnings.map((w, i) => <li key={`w-${i}`}>{w.message}</li>)}
              </ul>
            </div>
          )}

          <div className="rounded-lg bg-paper/45 p-3 sm:p-4">
            {steps.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center">
                <StepConnector top={false} bottom={false} onInsert={() => setPickerIndex(0)} label="Add first step" />
                <span className="text-xs text-muted">Choose Add step to add your first recipe step</span>
              </div>
            ) : (
              <div className="flex flex-col">
                {steps.map((s, idx) => {
                  if(source>=0 && idx>source && !visible.has(s.id)) return null;
                  const meta = stepMeta(s.type);
                  const theme = stepTheme(s.type);
                  const routes = stepRoutesForCard(s, steps);
                  const isLoop = Boolean(s.forEach || s.config?.forEach);
                  return (
                    <div key={`${s.id}-${idx}`} className="flex flex-col">
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => setEditingStepIdx(idx)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setEditingStepIdx(idx);
                          }
                        }}
                        className="panel group flex items-center justify-between gap-3 px-4 py-3 transition hover:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand-soft cursor-pointer"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', theme.iconBox)}>
                            {meta.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-semibold leading-snug text-ink group-hover:text-brand">
                                {s.name || s.label || meta.label}
                              </span>
                              <span className="rounded-md border border-line bg-paper/70 px-1.5 py-0.5 text-2xs font-medium text-muted">
                                {meta.pill || meta.label}
                              </span>
                              {isLoop && (
                                <span className="rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-2xs font-medium text-sky-700">
                                  forEach
                                </span>
                              )}
                              {typeof s.next === 'string' && s.next && s.next !== '__end__' && (
                                <Tag tone="info">Goes to {stepRefLabel(s.next, steps)}</Tag>
                              )}
                              {s.next === '__end__' && (
                                <Tag tone="neutral">Ends workflow</Tag>
                              )}
                              {viewTab === 'metrics' && metricsLoad.data?.steps?.[s.id] && (() => {
                                const m = metricsLoad.data.steps[s.id];
                                return (
                                  <>
                                    <Tag tone="accent" className="tabular-nums">{m.reached} reached</Tag>
                                    <Tag tone="success" className="tabular-nums">{m.succeeded} ok</Tag>
                                    {m.failed > 0 && <Tag tone="danger" className="tabular-nums">{m.failed} fail</Tag>}
                                    {m.dropOffPct > 0 && <Tag tone="warning" className="tabular-nums">{m.dropOffPct}% drop</Tag>}
                                  </>
                                );
                              })()}
                            </div>
                            <p className="mt-0.5 truncate text-xs text-muted">{summariseStep(s, steps)}</p>
                          </div>
                        </div>

                        <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums', theme.badge)}>
                          {idx + 1}
                        </span>
                      </div>

                      {routes.length > 0 && (
                        <div className="ml-5 mt-1.5 flex flex-wrap gap-2 pl-4 relative before:absolute before:left-0 before:top-0 before:h-4 before:w-3 before:rounded-bl-lg before:border-b-2 before:border-l-2 before:border-line sm:ml-7">
                          {routes.map((rt, ri) => (
                            <button type="button" aria-pressed={source===idx && focus?.index===ri}
                              onClick={()=>setFocus(source===idx && focus?.index===ri ? null : {id:s.id,index:ri})}
                              key={ri}
                              className="panel inline-flex items-center gap-1.5 px-2.5 py-1.5 text-2xs aria-pressed:ring-2 aria-pressed:ring-brand"
                            >
                              <span className={cx(
                                'rounded-md px-1.5 py-0.5 text-2xs font-semibold text-white',
                                rt.tone === 'emerald' ? 'bg-emerald-600' : 'bg-amber-500',
                              )}>
                                {rt.badge}
                              </span>
                              <span className="font-medium text-ink">{rt.text}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      {idx < steps.length - 1 && (
                        <StepConnector
                          top
                          bottom
                          onInsert={() => setPickerIndex(idx + 1)}
                          label={`Insert step after ${s.name || s.label || s.id}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <Button className="mt-3 w-full" onClick={() => setPickerIndex(steps.length)}>Add step</Button>
          </div>
        </div>

        {/* Right Pane: Safety Limits & Live Run Timeline */}
        <div className="panel space-y-3 p-4">
          <Heading>Safety and preview</Heading>

          {/* Locked Safety Rules */}
          <div className="space-y-2.5 rounded-lg border border-line bg-paper/30 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Glyph name="shield" className="text-emerald-700" />
                Locked safety rules
              </div>
              <TextButton onClick={() => setRulesOpen(true)}>
                All {LOCKED_SAFETY_RULES.length} rules
              </TextButton>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                'AI Disclosure',
                'No Payments / Card Holds',
                'Do-Not-Call Registry Check',
                'Instant Kill Switch',
                'Full Audio & Text Audit',
              ].map((pill) => (
                <Tag key={pill}>
                  <Glyph name="check" className="!h-3 !w-3 text-emerald-700" />
                  {pill}
                </Tag>
              ))}
            </div>
          </div>

          {/* Budget & Schedule Guards */}
          <div className="space-y-2.5 rounded-lg border border-line bg-paper/30 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Glyph name="calendar" className="text-brand" />
                Budget and schedule
              </div>
              <TextButton onClick={() => setLimitsOpen(true)}>
                Edit
              </TextButton>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Tag>
                Max £{maxSpend} / run
              </Tag>
              <Tag>
                Calls: {callHoursText(settingsLoad.data, limits)}
              </Tag>
              <Tag>
                {limits.mayCommit ? 'Commit enabled (gated)' : 'Info only'}
              </Tag>
            </div>
            <div className="space-y-1 pt-0.5">
              <div className="flex items-center justify-between text-2xs">
                <span className="text-muted">Estimated run cost:</span>
                <span className="font-semibold tabular-nums text-ink">£{estCost.toFixed(2)}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper">
                <div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${estPct}%` }} />
              </div>
            </div>
          </div>

          {/* Live Run Timeline (Preview) */}
          <div className="space-y-2.5 rounded-lg border border-line bg-paper/30 p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Glyph name="clock" className="text-brand" />
              Run preview
            </div>
            <div className="space-y-2.5">
              <div className="flex items-start gap-2.5 text-2xs">
                <span className="w-11 shrink-0 tabular-nums text-muted">09:00</span>
                <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-emerald-600" aria-hidden="true" />
                <span className="text-ink">Triggered: {summariseTrigger(trigger)}</span>
              </div>
              {steps.slice(0, 6).map((s, idx) => {
                const t = canonicalType(s.type);
                const dotColor = t.startsWith('wait') || t === 'if' || t === 'branch' || t === 'approval.ask'
                  ? 'bg-amber-500'
                  : idx <= 1
                    ? 'bg-emerald-600'
                    : 'bg-line';
                return (
                  <div key={`${s.id}-pv-${idx}`} className="flex items-start gap-2.5 text-2xs">
                    <span className="w-11 shrink-0 tabular-nums text-muted">09:0{Math.min(9, idx + 1)}</span>
                    <span className={cx('mt-1 h-2 w-2 shrink-0 rounded-full', dotColor)} aria-hidden="true" />
                    <span className="min-w-0 truncate text-ink">
                      Step {idx + 1}: {s.name || s.label || stepMeta(s.type).label}
                    </span>
                  </div>
                );
              })}
              {steps.length > 6 && (
                <div className="pl-[62px] text-2xs text-muted">+{steps.length - 6} more step{steps.length - 6 === 1 ? '' : 's'}</div>
              )}
            </div>
          </div>

          {/* Bottom Safety Score Pill */}
          <div className="panel flex items-center gap-2.5 px-3.5 py-2.5">
            <ScoreRing score={scoreOf(validation)} />
          </div>
        </div>
      </div>
      </>
      )}

      {pickerIndex !== null && (
        <StepPickerModal
          recordType={recipe.attached_record_type || (trigger.kind === 'event' ? (eventType(trigger.event)?.record || trigger.recordType) : null)}
          onPick={(s) => insertStepAt(pickerIndex, s)}
          onClose={() => setPickerIndex(null)}
        />
      )}

      {editingStepIdx !== null && steps[editingStepIdx] && (
        <StepConfigModal
          step={steps[editingStepIdx]}
          allSteps={steps}
          inputsList={recipe.inputs || []}
          recordType={recipe.attached_record_type || (trigger.kind === 'event' ? (eventType(trigger.event)?.record || trigger.recordType) : null)}
          isOneShot={Boolean(recipe.is_one_shot)}
          recipeId={recipe.id}
          onClose={() => setEditingStepIdx(null)}
          onMove={(dir) => {
            const nextIdx = editingStepIdx + dir;
            if (nextIdx < 0 || nextIdx >= steps.length) return;
            moveStep(editingStepIdx, dir);
            setEditingStepIdx(nextIdx);
          }}
          onDuplicate={() => duplicateStep(editingStepIdx)}
          onDelete={() => {
            const idx = editingStepIdx;
            setEditingStepIdx(null);
            deleteStep(idx);
          }}
          onSave={(updated) => {
            updateRecipe((r) => {
              const next = [...(r.steps || [])];
              next[editingStepIdx] = updated;
              return { ...r, steps: next };
            });
            setEditingStepIdx(null);
          }}
        />
      )}

      {draftOpen && <DraftWithAiModal attached={{ type: recipe.attached_record_type, id: recipe.attached_record_id }} onClose={()=>setDraftOpen(false)} onDrafted={draft=>{
        setDraftOpen(false);
        updateRecipe(current=>({...current,...draft,id:current.id,is_one_shot:current.is_one_shot,
          attached_record_id:current.attached_record_id,attached_record_type:current.attached_record_type,
          trigger:current.is_one_shot ? {kind:'manual'} : draft.trigger || current.trigger}));
      }}/>}
      {settingsOpen && (
        <RecipeSettingsModal recipe={recipe} onChange={updateRecipe} onClose={() => setSettingsOpen(false)} />
      )}

      {limitsOpen && (
        <RecipeLimitsModal recipe={recipe} onChange={updateRecipe} onClose={() => setLimitsOpen(false)} />
      )}

      {rulesOpen && <LockedRulesModal onClose={() => setRulesOpen(false)} />}
      {duplicating && <DuplicateRecipe recipe={recipe} onClose={() => setDuplicating(false)} />}
      {enrolling && <EnrolRecords recipe={enrolling} onClose={() => { setEnrolling(null); if (isNew && recipe.id) onSaved(recipe); }} />}

      {runTarget && (
        <StartRunModal
          recipeId={runTarget.id}
          defaultDryRun={runTarget.defaultDryRun}
          rerun={runTarget.rerun}
          onClose={() => {setRunTarget(null); if(isNew && recipe.id)onSaved(recipe);}}
          onStarted={(res) => {
            setRunTarget(null);
            const rid = res?.run?.id || res?.id;
            if (rid) onOpenRun(rid);
          }}
        />
      )}
    </div>
  );
}


// ================================================================= Run Timeline View

function BookingReview({ev, runId, act, busy}) {
  const local = value => {
    if (!value) return '';
    const d = new Date(value);
    return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  };
  const [start,setStart] = useState(local(ev.start_at));
  const [end,setEnd] = useState(local(ev.end_at));
  return <details className="w-full">
    <summary>{ev.sync_approved_at ? 'Approved for sync · Edit times' : 'Review for calendar sync'}</summary>
    <p className="my-2 text-xs">Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Enable bookings in <a className="underline" href="#/settings/calendar">Calendar settings</a> for n8n to collect them.</p>
    <div className="flex flex-wrap items-end gap-2">
      <TextInput type="datetime-local" label="Start" value={start} onChange={setStart}/>
      <TextInput type="datetime-local" label="End" value={end} onChange={setEnd}/>
      <Button size="sm" disabled={busy || !(Date.parse(end)>Date.parse(start))}
        onClick={()=>act(()=>api.post('/api/runs/'+runId+'/bookings/'+ev.id,
          {start:new Date(start).toISOString(),end:new Date(end).toISOString()}))}>Approve times for sync</Button>
    </div>
  </details>;
}

function RunTimelineView({ runId }) {
  // Remembered, so a refresh that fails keeps the last view on screen.
  const load = useLoad(() => api.get(`/api/runs/${runId}`), `run:${runId}`, { remember: true });
  const [busy, setBusy] = useState(false);
  // Follows the run while the page is open and in view (F-462). Slower once it has finished, for a late call report.
  const live = !RUN_FINISHED.includes(load.data?.run?.status);
  const { reload } = load;
  useEffect(() => {
    if (busy) return undefined;
    const refresh = () => { if (document.visibilityState === 'visible') reload(); };
    const timer = setInterval(refresh, live ? 4000 : 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [reload, live, busy]);
  const [error, setError] = useState(null);
  const [replyTarget, setReplyTarget] = useState(null);
  const [replyForm, setReplyForm] = useState({ from: '', subject: '', body: '' });
  const [expandedCalls, setExpandedCalls] = useState({});
  const [callDetail, setCallDetail] = useState(null);
  const [pickedChoice, setPickedChoice] = useState({});
  const [duplicating, setDuplicating] = useState(false);
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const runStatus = load.data?.run?.status;

  useEffect(() => {
    if (!runId || !runStatus) return undefined;
    let cancelled = false;
    setSummaryLoading(true);
    api.post(`/api/runs/${encodeURIComponent(runId)}/summary`, {})
      .then((res) => { if (!cancelled && res?.summary) setSummary(res); })
      .catch(() => {})
      .finally(() => { if (!cancelled) setSummaryLoading(false); });
    return () => { cancelled = true; };
  }, [runId, runStatus]);

  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const cancelRun = async () => {
    if (!(await confirmDialog({
      title: 'Cancel recipe run',
      message: 'Cancelling stops future steps. Messages or calls already sent cannot be unsent.',
      confirmLabel: 'Cancel run',
      cancelLabel: 'Keep running',
      danger: true,
    }))) return;
    await act(() => api.post(`/api/runs/${runId}/cancel`, {}));
  };

  const inspectCall = async (callId) => {
    try {
      const full = await api.get(`/api/calls/${callId}`);
      setCallDetail(full);
    } catch (e) {
      setError(e);
    }
  };

  const sendMockReply = async (e) => {
    e.preventDefault();
    if (!replyTarget) return;
    await act(async () => {
      await api.post('/api/dev/mock/email-reply', {
        threadId: replyTarget.thread_id,
        from: replyForm.from || replyTarget.to_addresses?.[0] || 'contact@example.com',
        subject: replyForm.subject || `Re: ${replyTarget.subject || ''}`,
        body: replyForm.body,
      });
      setReplyTarget(null);
      setReplyForm({ from: '', subject: '', body: '' });
    });
  };

  const stepType = (sr) => canonicalType(load.data?.recipe?.steps?.find((s) => s.id === sr.step_id)?.type);
  const sendsSomething = (sr) => ['call.place', 'email.send', 'sms.send'].includes(stepType(sr));
  const heldBack = (sr) => sr.status === 'pending' && sr.wake_at && Date.parse(sr.wake_at) > Date.now() + 20000;
  const canRetry = (sr) => sr.status === 'failed' && !load.data.run?.dry_run
    && (sr.parent_step_run_id ? !['cancelled', 'expired', 'paused'].includes(load.data.run?.status) : load.data.run?.status === 'failed' && load.data.run.current_step_id === sr.step_id);

  const runNow = async (sr) => {
    if (sr.defer_reason === 'call_hours' && !(await confirmDialog({
      title: 'Call now?',
      message: `This is outside your call hours. The call goes out straight away.`,
      confirmLabel: 'Call now',
      danger: false,
    }))) return;
    await act(() => api.post(`/api/runs/${runId}/run-now`, { stepRunId: sr.id }));
  };
  const retry = async (sr) => {
    if (sendsSomething(sr) && !(await confirmDialog({
      title: 'Try this step again?',
      message: 'Check the first attempt did not reach them, or they may be contacted twice. The run then carries on.',
      confirmLabel: 'Retry step',
      danger: false,
    }))) return;
    await act(() => api.post(`/api/runs/${runId}/retry-step`, { stepRunId: sr.id }));
  };

  const decideApproval = async (approval, decision) => {
    await act(() => api.post(`/api/approvals/${approval.id}/decide`, {
      decision,
      ...(decision === 'approve' && pickedChoice[approval.id]
        ? { payload: { ...(approval.payload || {}), choice: pickedChoice[approval.id] } }
        : {}),
    }));
  };

  if (load.loading && !load.data) return <Loading />;
  if (load.error && !load.data) return <ErrorNotice error={load.error} onRetry={load.reload} />;
  if (!load.data) return null;

  const {
    run,
    recipe,
    stepRuns = [],
    calls = [],
    mockEmails = [],
    approvals = [],
    calendarEvents = [],
    auditEvents = [],
    propertyLog = [],
  } = load.data;

  const waitingStep = stepRuns.find((sr) => (sr.status === 'waiting' || sr.status === 'pending') && sr.wake_at);
  const nextWake = waitingStep?.wake_at || run?.wake_at;
  const isFinished = RUN_FINISHED.includes(run?.status);
  const stepDef = (stepId) => recipe?.steps?.find((s) => s.id === stepId);
  const stepName = (stepId) => stepDef(stepId)?.label || stepId;

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackLink href="#/recipes/runs">All runs</BackLink>
        <IconButton boxed icon="refresh" busy={busy} disabled={busy} label={isFinished ? 'Refresh' : 'Check now'} onClick={() => (isFinished ? load.reload() : act(() => api.post(`/api/runs/${runId}/tick`, {})))} />
      </div>

      <ErrorNotice error={error || load.error} />

      <Card>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Heading as="h2" size="title">{recipe?.name || run?.recipe_id}</Heading>
              <Tag tone={RUN_STATUS_TONES[run?.status] || 'neutral'}>{run?.status}</Tag>
              <Tag>v{run?.recipe_version}</Tag>
              {run?.dry_run && <Tag tone="warning">Dry run{run.mock_scenario ? ` · ${run.mock_scenario}` : ''}</Tag>}
              {run?.one_shot && <Tag tone="accent">One Shot</Tag>}
              {run?.record_type && run?.record_id && (
                <Tag tone="info">
                  {run.record_type}: {load.data.attached?.href
                    ? <a className="hover:underline" href={load.data.attached.href}>{load.data.attached.label}</a>
                    : load.data.attached?.label || run.record_id}
                </Tag>
              )}
              <SafetyGatePill />
              <ActivityButton size="sm" type="recipe_run" id={run?.id}/>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              <span>Started: {formatLondonTime(run?.started_at)}</span>
              {nextWake && !isFinished && <span className="font-medium text-ink">Next step: {formatLondonTime(nextWake)}</span>}
              {run?.expires_at && <span>Expires: {formatLondonTime(run.expires_at)}</span>}
              {run?.property_id && (
                <a href={`#/property/${run.property_id}`} className="font-medium text-brand hover:underline">Open property</a>
              )}
              {run?.recipe_id && (
                <a href={`#/recipes/${run.recipe_id}`} className="font-medium text-brand hover:underline">{isFinished && run.one_shot ? 'Add steps or run again' : 'Edit recipe'}</a>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {run?.status === 'paused' ? (
              <Button variant="primary" size="sm" disabled={busy} onClick={() => act(() => api.post(`/api/runs/${runId}/resume`, {}))}>Resume</Button>
            ) : !isFinished && (
              <Button size="sm" disabled={busy} onClick={() => act(() => api.post(`/api/runs/${runId}/pause`, {}))}>Pause</Button>
            )}
            {!isFinished && (
              <>
                {run?.dry_run && (
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => act(() => api.post(`/api/runs/${runId}/tick`, { advanceMinutes: 2880 }))}>
                    Skip 2 days (test)
                  </Button>
                )}
                <Button size="sm" variant="danger" disabled={busy} onClick={cancelRun}>Cancel</Button>
              </>
            )}
            {run?.recipe_id && <ActionsMenu size="sm" items={[
              { label: 'Rename', onClick: () => act(() => renameRecipe({ ...recipe, id: run.recipe_id })) },
              { label: isFinished && run.one_shot ? 'Add steps or run again' : 'Edit steps', onClick: () => navigate(`/recipes/${run.recipe_id}`) },
              { label: 'Duplicate', onClick: () => setDuplicating(true) },
              run.one_shot && { label: 'All one-shots', onClick: () => navigate('/recipes/one-shots') },
            ]} />}
          </div>
        </div>
        {!isFinished && (
          <p className="mt-2 text-2xs text-muted">
            Cancelling stops future steps. Messages or calls already sent cannot be unsent.
          </p>
        )}
      </Card>

      {(summary?.summary || summaryLoading) && (
        <Card>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <Heading size="label">Workflow summary</Heading>
                {summary?.source === 'ai' && <Tag tone="accent">AI</Tag>}
              </div>
              <p className="text-sm leading-relaxed text-ink">
                {summary?.summary || 'Generating summary…'}
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* F-126 AI Stage Review */}
      {run?.ai_review && (
        <Card
          title="AI Stage Review"
          subtitle={run.ai_review.checkedAt ? `Last checked ${formatLondonTime(run.ai_review.checkedAt)}` : undefined}
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              {run.ai_review.agent && <Tag>{run.ai_review.agent}</Tag>}
              {run.ai_review.needsApproval && <Tag tone="warning">Needs approval</Tag>}
              {run.ai_review.important && <Tag tone="accent">Important</Tag>}
            </div>
          }
        >
          <div className="space-y-1 text-xs sm:text-sm">
            {run.ai_review.summary && <p className="text-ink"><LinkedText>{run.ai_review.summary}</LinkedText></p>}
            {run.ai_review.recommendedAction && (
              <p className="text-muted"><span className="font-semibold text-ink">Recommended next:</span> {run.ai_review.recommendedAction}</p>
            )}
          </div>
        </Card>
      )}

      {/* Inline Pending Approvals */}
      {approvals.length > 0 && (
        <Card title="Approvals" info="Action required before the recipe proceeds">
          <div className="space-y-2">
            {approvals.map((a) => {
              const options = a.payload?.options || a.payload?.choices || [];
              const pending = a.status === 'pending';
              return (
                <div key={a.id} className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 sm:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-ink">{a.title}</div>
                    <Tag tone={a.status === 'pending' ? 'warning' : a.status === 'rejected' ? 'danger' : 'success'}>{a.status}</Tag>
                  </div>
                  {a.summary && <p className="text-xs leading-snug text-ink/90 sm:text-sm"><LinkedText>{a.summary}</LinkedText></p>}
                  {pending && Array.isArray(options) && options.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {options.map((opt, idx) => {
                        const val = typeof opt === 'string' ? opt : opt.key || opt.value || opt.label;
                        const label = typeof opt === 'string' ? opt : opt.label || val;
                        const selected = pickedChoice[a.id] === val;
                        return (
                          <Chip active={selected}
                            key={idx}
                            onClick={() => setPickedChoice((p) => ({ ...p, [a.id]: val }))}
                          >
                            {label}
                          </Chip>
                        );
                      })}
                    </div>
                  )}
                  {pending && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => decideApproval(a, 'approve')}>
                        {pickedChoice[a.id] ? `Approve (${pickedChoice[a.id]})` : 'Approve'}
                      </Button>
                      <Button size="sm" variant="danger" disabled={busy} onClick={() => decideApproval(a, 'reject')}>
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Calendar Events */}
      {calendarEvents.length > 0 && (
        <Card title="Calendar events">
          <div className="space-y-1.5">
            {calendarEvents.map((ev) => (
              <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-paper/50 px-2.5 py-2 text-xs sm:text-sm">
                <div className="min-w-0">
                  <div className="font-medium text-ink">{ev.title}</div>
                  <div className="text-xs text-muted">
                    {ev.calendar} calendar · {ev.start_at ? formatLondonTime(ev.start_at) : 'Time required'}
                    {ev.end_at ? ` – ${formatLondonTime(ev.end_at)}` : ''}
                    {ev.confirmation_ref ? ` · Ref: ${ev.confirmation_ref}` : ''}
                  </div>
                </div>
                <Tag tone={ev.tentative ? 'warning' : 'success'}>{ev.tentative ? 'Tentative' : 'Confirmed'}</Tag>
                {!run.dry_run && !['cancelled','expired','failed'].includes(run.status) &&
                  <BookingReview ev={ev} runId={runId} act={act} busy={busy}/>}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Vertical Step Timeline */}
      <Card title="Step timeline" subtitle={`${stepRuns.length} step execution${stepRuns.length === 1 ? '' : 's'}`}>
        {stepRuns.length === 0 ? (
          <p className="text-xs text-muted">No steps executed yet.</p>
        ) : (
          <div className="relative space-y-2.5 pl-4 before:absolute before:bottom-4 before:left-[6px] before:top-4 before:w-px before:bg-line">
            {stepRuns.map((sr) => {
              const stepEmails = mockEmails.filter((m) => m.step_run_id === sr.id);
              const stepCalls = calls.filter((c) => c.step_run_id === sr.id);
              const def = stepDef(sr.step_id);
              const meta = def ? stepMeta(def.type) : null;
              const theme = def ? stepTheme(def.type) : null;
              const dotTone = sr.status === 'succeeded' ? 'bg-emerald-600 ring-emerald-100' : sr.status === 'failed' ? 'bg-rose-600 ring-rose-100' : sr.status === 'waiting' ? 'bg-amber-500 ring-amber-100' : sr.status === 'running' ? 'bg-brand ring-brand-soft' : 'bg-muted/50 ring-paper';
              return (
                <div key={sr.id} className="panel relative space-y-2 p-2.5 sm:p-3">
                  <span className={cx('absolute -left-4 top-3.5 h-2.5 w-2.5 -translate-x-[0.5px] rounded-full ring-2', dotTone)} aria-hidden="true" />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {meta && theme && (
                        <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-md', theme.iconBox)}>
                          {meta.icon}
                        </span>
                      )}
                      <span className="text-sm font-semibold text-ink">{stepName(sr.step_id)}</span>
                      <code className="rounded-md bg-paper px-1.5 py-0.5 text-2xs text-muted">{sr.step_id}</code>
                      <Tag tone={STEP_STATUS_TONES[sr.status] || 'neutral'}>{sr.status}</Tag>
                      <Tag>Attempt #{sr.attempt || 1}</Tag>
                      {sr.item_index !== null && sr.item_index !== undefined && (
                        <Tag tone="accent">Item #{sr.item_index + 1}</Tag>
                      )}
                    </div>
                    <span className="flex flex-wrap items-center gap-2 text-2xs tabular-nums text-muted">
                      {sr.finished_at ? formatLondonTime(sr.finished_at) : sr.started_at ? formatLondonTime(sr.started_at) : sr.wake_at ? `Wakes ${formatLondonTime(sr.wake_at)}` : ''}
                      {!isFinished && ['pending', 'running', 'waiting'].includes(sr.status) && def?.type !== 'approval.ask' && (
                        <Button size="sm" disabled={busy} onClick={() => act(() => api.post(`/api/runs/${runId}/skip-step`, { stepRunId: sr.id }))}>Skip step</Button>
                      )}
                    </span>
                  </div>

                  {heldBack(sr) ? (
                    <Notice tone={sr.defer_reason ? 'neutral' : 'warning'}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {sr.error && <>{sr.error} </>}
                          <strong className="whitespace-nowrap">{run?.status === 'paused' ? 'Due' : sr.defer_reason === 'delivery' ? 'Checks again' : 'Runs by itself'} {formatLondonTime(sr.wake_at)}</strong>
                        </span>
                        {!run?.dry_run && run?.status !== 'paused' && sr.defer_reason !== 'delivery' && <Button size="sm" disabled={busy} onClick={() => runNow(sr)}>Run now</Button>}
                      </div>
                    </Notice>
                  ) : sr.error && (
                    <Notice tone="danger">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>{sr.error}</span>
                        {canRetry(sr) && <Button size="sm" disabled={busy} onClick={() => retry(sr)}>Retry step</Button>}
                      </div>
                    </Notice>
                  )}

                  {(() => {
                    const summary = describeStepRun(sr, {
                      stepType: def?.type,
                      stepName: stepName(sr.step_id),
                      emails: stepEmails,
                      calls: stepCalls,
                      dryRun: Boolean(run?.dry_run),
                    });
                    return (
                      <div className="rounded-lg border border-line/80 bg-paper/70 px-3 py-2 text-xs">
                        <div className="text-2xs font-semibold uppercase tracking-wide text-muted">Simplified Output</div>
                        <p className="mt-0.5 leading-snug text-ink"><LinkedText>{summary}</LinkedText></p>
                      </div>
                    );
                  })()}

                  {sr.resolved_config && (
                    <details className="text-xs">
                      <summary>Resolved config</summary>
                      <pre className="mt-1 max-h-40 overflow-auto rounded-lg bg-paper p-2 font-mono text-2xs">{JSON.stringify(sr.resolved_config, null, 2)}</pre>
                    </details>
                  )}

                  {sr.output && (
                    <details className="text-xs">
                      <summary>Raw output (JSON)</summary>
                      <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-paper p-2 font-mono text-2xs">{JSON.stringify(sr.output, null, 2)}</pre>
                    </details>
                  )}

                  {/* Inline Mock Emails */}
                  {stepEmails.map((em) => (
                    <div key={em.id} className="space-y-1.5 rounded-lg border border-line bg-paper/55 p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <Tag tone={em.direction === 'in' ? 'accent' : 'info'}>{em.direction === 'in' ? 'Inbound email' : 'Mock outbound email'}</Tag>
                          <span className="truncate font-semibold text-ink">{em.subject}</span>
                        </div>
                        {run?.dry_run && em.direction === 'out' && (
                          <Button
                            size="sm"
                            onClick={() => {
                              setReplyTarget(em);
                              setReplyForm({
                                from: em.to_addresses?.[0] || 'contractor@example.com',
                                subject: `Re: ${em.subject || ''}`,
                                body: 'Thanks — I can do £450 on Tuesday morning.',
                              });
                            }}
                          >
                            Simulate reply
                          </Button>
                        )}
                      </div>
                      <div className="text-2xs text-muted">
                        From: {em.from_address} → To: {(em.to_addresses || []).join(', ')} · Thread: <code>{em.thread_id}</code>
                      </div>
                      <p className="whitespace-pre-wrap text-ink">{em.body}</p>
                      {replyTarget?.id === em.id && (
                        <form onSubmit={sendMockReply} className="mt-2 space-y-2 rounded-lg border border-brand/30 bg-surface p-2.5">
                          <div className="font-semibold text-brand">Simulate inbound email reply</div>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <TextInput label="From" value={replyForm.from} onChange={(v) => setReplyForm({ ...replyForm, from: v })} />
                            <TextInput label="Subject" value={replyForm.subject} onChange={(v) => setReplyForm({ ...replyForm, subject: v })} />
                          </div>
                          <TextArea label="Reply body" rows={2} value={replyForm.body} onChange={(v) => setReplyForm({ ...replyForm, body: v })} />
                          <div className="flex flex-wrap gap-1.5">
                            <Button type="submit" size="sm" variant="primary" disabled={busy}>Send mock reply</Button>
                            <Button size="sm" onClick={() => setReplyTarget(null)}>Cancel</Button>
                          </div>
                        </form>
                      )}
                    </div>
                  ))}

                  {/* Inline Call Cards */}
                  {stepCalls.map((c) => {
                    const isOpen = !!expandedCalls[c.id];
                    return (
                      <div key={c.id} className="space-y-1.5 rounded-lg border border-line bg-paper/55 p-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Tag tone="success">{c.direction} call</Tag>
                            <Tag tone={c.status === 'completed' ? 'success' : 'warning'}>{c.status}</Tag>
                            <span className="font-medium text-ink">{c.from_number} → {c.to_number}</span>
                            <span className="tabular-nums text-muted">({c.duration_sec}s)</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Button size="sm" onClick={() => setExpandedCalls((e) => ({ ...e, [c.id]: !e[c.id] }))}>
                              {isOpen ? 'Hide transcript' : 'Transcript & fields'}
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => inspectCall(c.id)}>Full call record</Button>
                          </div>
                        </div>
                        {c.summary && <p className="text-ink"><LinkedText>{c.summary}</LinkedText></p>}
                        {isOpen && (
                          <div className="space-y-2 border-t border-line pt-2">
                            {c.extracted && (
                              <div>
                                <div className="font-semibold text-muted">Extracted fields</div>
                                <pre className="mt-1 overflow-auto rounded-lg bg-surface p-2 font-mono text-2xs">{JSON.stringify(c.extracted, null, 2)}</pre>
                              </div>
                            )}
                            <div>
                              <div className="font-semibold text-muted">Transcript</div>
                              {Array.isArray(c.transcript) && c.transcript.length > 0 ? (
                                <ul className="mt-1 space-y-1 rounded-lg bg-surface p-2">
                                  {c.transcript.map((turn, ti) => (
                                    <li key={ti}>
                                      <strong className="text-ink">{turn.role || turn.speaker || 'Speaker'}:</strong>{' '}
                                      <span>{turn.text || turn.content || JSON.stringify(turn)}</span>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="text-muted">No transcript lines recorded.</p>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Unlinked mock emails / calls if any were attached at run level */}
      {mockEmails.filter((m) => !stepRuns.some((sr) => sr.id === m.step_run_id)).length > 0 && (
        <Card title="Email thread messages">
          <div className="space-y-2">
            {mockEmails.filter((m) => !stepRuns.some((sr) => sr.id === m.step_run_id)).map((em) => (
              <div key={em.id} className="space-y-1 rounded-lg border border-line bg-paper/50 p-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Tag tone={em.direction === 'in' ? 'accent' : 'info'}>{em.direction}</Tag>
                    <strong>{em.subject}</strong>
                  </div>
                  <span className="tabular-nums text-muted">{formatLondonTime(em.created_at)}</span>
                </div>
                <div className="text-muted">From {em.from_address} · Thread {em.thread_id}</div>
                <p className="whitespace-pre-wrap text-ink">{em.body}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {propertyLog.length > 0 && (
        <Card title="Property log entries">
          <ul className="divide-y divide-line text-xs sm:text-sm">
            {propertyLog.map((entry) => (
              <li key={entry.id} className="py-1.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <Tag>{entry.entry_type}</Tag>
                  <span className="tabular-nums">{formatLondonTime(entry.created_at)}</span>
                </div>
                <p className="mt-1 text-ink">{entry.text}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Audit log */}
      <Card padded={false}>
        <div className="border-b border-line px-3 py-2 sm:px-3.5">
          <Heading as="h2">Audit log</Heading>
        </div>
        <Table
          rows={auditEvents}
          empty={<p className="px-4 py-4 text-xs text-muted">No audit events recorded yet.</p>}
          columns={[
            { key: 'at', label: 'Time (London)', render: (e) => formatLondonTime(e.at) },
            { key: 'actor', label: 'Actor', render: (e) => <Tag>{e.actor}</Tag> },
            { key: 'type', label: 'Event', render: (e) => <code className="text-xs">{e.type}</code> },
            { key: 'detail', label: 'Detail', wrap: true, render: (e) => <code className="text-xs text-muted">{JSON.stringify(e.detail || {})}</code> },
          ]}
        />
      </Card>

      {duplicating && <DuplicateRecipe recipeId={run.recipe_id} run={run} onClose={() => setDuplicating(false)} />}
      {callDetail && (
        <Modal open wide title="Call record" onClose={() => setCallDetail(null)} footer={<Button onClick={() => setCallDetail(null)}>Close</Button>}>
          <pre className="max-h-96 overflow-auto rounded-lg bg-paper p-3 font-mono text-xs">{JSON.stringify(callDetail, null, 2)}</pre>
        </Modal>
      )}
    </div>
  );
}

// ================================================================= Runs List View

function RunsListView() {
  const [duplicating, setDuplicating] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const runsLoad = useLoad(
    () => api.get('/api/recipes/runs', statusFilter ? { status: statusFilter } : undefined),
    `runs:${statusFilter}`,
  );

  const rows = Array.isArray(runsLoad.data) ? runsLoad.data : runsLoad.data?.runs || [];
  const [skipping, setSkipping] = useState(null);
  const [skipError, setSkipError] = useState(null);
  const skip = async (r) => {
    if (!(await confirmDialog({
      title: 'Skip this step',
      message: `“${r.recipe_name || 'This run'}” carries on from the step after ${r.current_step_id || 'this one'}.`,
      confirmLabel: 'Skip', cancelLabel: 'Cancel',
    }))) return;
    setSkipping(r.id);
    setSkipError(null);
    try { await api.post(`/api/runs/${r.id}/skip-step`, { stepRunId: r.active_step_run_id }); } catch (e) { setSkipError(e); }
    setSkipping(null);
    runsLoad.reload();
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <Chip active={!statusFilter}
          onClick={() => setStatusFilter('')}
        >
          All
        </Chip>
        {RUN_STATUSES.map((s) => (
          <Chip active={statusFilter === s}
            key={s}
            onClick={() => setStatusFilter(s)}
          >
            {s.replace(/_/g, ' ')}
          </Chip>
        ))}
      </div>

      <ErrorNotice error={skipError || runsLoad.error} onRetry={runsLoad.reload} />

      <Card padded={false}>
        {runsLoad.loading && !runsLoad.data ? (
          <Loading />
        ) : (
          <Table
            rows={rows}
            onRowClick={(r) => navigate(`/recipes/runs/${r.id}`)}
            empty={
              <div className="p-4">
                <EmptyState
                  title="No recipe runs yet"
                  body="Start a dry run or live run from any recipe to follow its timeline here."
                />
              </div>
            }
            columns={[
              {
                key: 'recipe',
                label: 'Recipe',
                render: (r) => (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink">{r.recipe_name || r.recipe_id}</span>
                    <Tag>v{r.recipe_version}</Tag>
                    {r.dry_run && <Tag tone="warning">Dry run</Tag>}
                    {r.one_shot && <Tag tone="accent">One Shot</Tag>}
                    {r.record_type && <Tag tone="info">{r.record_type}</Tag>}
                  </div>
                ),
              },
              { key: 'status', label: 'Status', render: (r) => <Tag tone={RUN_STATUS_TONES[r.status] || 'neutral'}>{r.status}</Tag> },
              { key: 'step', label: 'Current step', render: (r) => (
                <div className="flex items-center gap-2">
                  {r.current_step_id ? <code className="text-xs">{r.current_step_id}</code> : '—'}
                  {r.active_step_run_id && <span onClick={(e) => e.stopPropagation()}><Button size="sm" disabled={skipping === r.id} onClick={() => skip(r)}>Skip</Button></span>}
                </div>
              ) },
              { key: 'started', label: 'Started (London)', render: (r) => formatLondonTime(r.started_at) },
              {
                key: 'act',
                label: '',
                align: 'right',
                render: (r) => <ActionsMenu icon="more" label={`Actions for ${r.recipe_name || 'this run'}`} items={[
                  { label: 'Open', onClick: () => navigate(`/recipes/runs/${r.id}`) },
                  r.recipe_id && { label: 'Duplicate', onClick: () => setDuplicating(r) },
                ]} />,
              },
            ]}
          />
        )}
      </Card>
      {duplicating && <DuplicateRecipe recipeId={duplicating.recipe_id} run={duplicating} onClose={() => setDuplicating(null)} />}
    </div>
  );
}

// ================================================================= One Shots View (F-130)

/** Delete several after one question. What could not be deleted stays ticked, with the reason. */
async function deleteRecipes(list, noun) {
  const many = list.length > 1;
  if (!(await confirmDialog({
    title: many ? `Delete ${list.length} ${noun}s` : `Delete ${noun}`,
    message: `${list.slice(0, 5).map((r) => `“${r.name}”`).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}. Past runs stay in the audit log.`,
    confirmLabel: 'Delete', cancelLabel: 'Cancel', danger: true,
  }))) return null;
  const failed = [];
  let error = null;
  for (const r of list) {
    try { await api.del(`/api/recipes/${r.id}`); } catch (e) { failed.push(r.id); error = e; }
  }
  return { failed, error };
}

function OneShotsView({ onOpenRun }) {
  const [building, setBuilding] = useState(false);
  useNewLink('one-shot', () => setBuilding(true));
  const [includeHidden, setIncludeHidden] = useState(false);
  const oneShotsLoad = useLoad(
    () => api.get('/api/recipes', { is_one_shot: 'true', ...(includeHidden ? { include_hidden: 'true' } : {}) }),
    `oneshots:${includeHidden}`,
  );

  const [error,setError]=useState(null);
  const oneShots=oneShotsLoad.data || [];
  // Another tab or a phone may have started one since this list was read.
  const reload = oneShotsLoad.reload;
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);
  const [duplicating, setDuplicating] = useState(null);
  const ticked = useTicked(oneShots.filter((r) => r.is_one_shot).map((r) => r.id));
  const [deleting, setDeleting] = useState(false);
  const deleteTicked = async () => {
    setDeleting(true);
    setError(null);
    try {
      const result = await deleteRecipes(oneShots.filter((r) => ticked.ids.includes(r.id)), 'one-shot');
      if (!result) return;
      await reload();
      ticked.set(result.failed);
      setError(result.error);
    } finally { setDeleting(false); }
  };
  const deleteOneShot = async (r) => {
    if (!(await confirmDialog({
      title: 'Delete one shot',
      message: `Remove "${r.name}"?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    try {
      await api.del(`/api/recipes/${r.id}`);
      await oneShotsLoad.reload();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <Card title="One shots" info="Build a recipe for one record and run it once.">
        <Button variant="primary" onClick={()=>navigate('/recipes/new?once=new')}>New one shot</Button>
        <ErrorNotice error={error}/>
      </Card>

      <Card
        title="Recent one-shots"
        info="Each one is hidden 90 days after you make it. Turn on Show archived to see them."
        actions={
          <Toggle label="Show archived (>90 days)" checked={includeHidden} onChange={setIncludeHidden} />
        }
      >
        <ErrorNotice error={oneShotsLoad.error} onRetry={oneShotsLoad.reload} />
        {oneShotsLoad.loading ? (
          <Loading />
        ) : oneShots.length === 0 ? (
          <EmptyState
            title="No active one shots"
            body="Press New one shot. It stays here for 90 days after you make it."
          />
        ) : (
          <div className="divide-y divide-line">
            <TickedBar ticked={ticked} busy={deleting} total={oneShots.filter((r) => r.is_one_shot).length} onDelete={deleteTicked} />
            {oneShots.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 gap-2.5">
                {r.is_one_shot && <RowTick ticked={ticked} id={r.id} name={r.name} />}
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a href={`#/recipes/${r.id}`} className="text-sm font-semibold text-ink hover:text-brand">{r.name}</a>
                    <Tag tone="accent">One Shot</Tag>
                    {r.agent_key_id && <Tag tone="warning">Built by an agent · check it</Tag>}
                    {r.attached_record_type && <Tag tone="info">{r.attached_record_type}</Tag>}
                    {r.last_run?.status && (
                      <Tag tone={RUN_STATUS_TONES[r.last_run.status] || 'neutral'}>Last run: {r.last_run.status}</Tag>
                    )}
                  </div>
                  <div className="text-xs text-muted">
                    {r.created_at && `Made ${formatLondonTime(r.created_at)} · `}{r.description || `${(r.steps || []).length} step${(r.steps || []).length === 1 ? '' : 's'}`}
                    {r.hidden_after && ` · Auto-hides ${formatLondonTime(r.hidden_after)}`}
                  </div>
                </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {r.last_run?.id && <Button size="sm" onClick={() => onOpenRun(r.last_run.id)}>View run</Button>}
                  <ActionsMenu size="sm" items={[
                    { label: 'Edit steps', onClick: () => navigate(`/recipes/${r.id}`) },
                    { label: 'History', onClick: () => navigate(`/recipes/${r.id}?tab=history`) },
                    { label: 'Errors and blocked', onClick: () => navigate(`/recipes/${r.id}?tab=errors`) },
                    { label: 'Rename', onClick: async () => { try { if (await renameRecipe(r)) reload(); } catch (e) { setError(e); } } },
                    { label: 'Duplicate', onClick: () => setDuplicating(r) },
                    r.is_one_shot && 'divider',
                    r.is_one_shot && { label: 'Delete', danger: true, onClick: () => deleteOneShot(r) },
                  ]} />
                  {r.is_one_shot && <IconButton icon="close" label={`Delete ${r.name}`} onClick={() => deleteOneShot(r)} />}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
      {building && <SequenceBuilder oneShot onClose={() => setBuilding(false)} onSaved={(saved) => { setBuilding(false); navigate(`/recipes/${saved.id}`); }} />}
      {duplicating && <DuplicateRecipe recipe={{ ...duplicating, is_one_shot: true }} onClose={() => setDuplicating(null)} onDone={reload} />}
    </div>
  );
}

// ================================================================= Recipe List Card

function RecipeListCard({ r, ticked, busy, onEdit, onToggle, onRun, onEnrol, onDuplicate, onDelete }) {
  return (
    <Card>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 gap-2.5">
        <RowTick ticked={ticked} id={r.id} name={r.name} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <a
              href={`#/recipes/${r.id}`}
              onClick={isSequence(r) ? (e) => { e.preventDefault(); onEdit(r); } : undefined}
              className="font-display text-base font-semibold text-ink hover:text-brand"
            >
              {r.name}
            </a>
            <Tag>v{r.version}</Tag>
            {r.is_example && <Tag tone="accent">Sample</Tag>}
            {r.agent_key_id && <Tag tone="warning">Built by an agent · check it</Tag>}
            {r.attached_record_type && <Tag tone="info">Linked: {r.attached_record_type}</Tag>}
            {r.folder && <Tag tone="info">{r.folder}</Tag>}
            {r.last_run?.status && (
              <Tag tone={RUN_STATUS_TONES[r.last_run.status] || 'neutral'}>
                Last run: {r.last_run.status}
              </Tag>
            )}
          </div>
          {r.description && <p className="text-xs leading-snug text-muted sm:text-sm">{r.description}</p>}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted">
            {isSequence(r) ? (
              <span>{r.steps.filter((s) => s.type !== 'approval.ask').map((s) => stepMeta(s.type).label).join(' → ')}</span>
            ) : (
              <>
                <span>{summariseTrigger(r.trigger)}</span>
                <span>{(r.steps || []).length} step{(r.steps || []).length === 1 ? '' : 's'}</span>
              </>
            )}
            {r.updated_at && <span>Updated {formatLondonTime(r.updated_at)}</span>}
          </div>
        </div>
        </div>

        <div className="flex flex-nowrap items-center gap-1.5 border-t border-line/70 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
          <div className="mr-auto sm:mr-0"><Toggle label="Enabled" checked={r.enabled !== false} onChange={() => onToggle(r)} /></div>
          <ActionsMenu size="sm" disabled={busy} items={[
            { label: 'Edit', onClick: () => onEdit(r) },
            !r.is_example && { label: 'Metrics', onClick: () => navigate(`/recipes/${r.id}?tab=metrics`) },
            !r.is_example && { label: 'Versions', onClick: () => navigate(`/recipes/${r.id}?tab=versions`) },
            !r.is_example && { label: 'History', onClick: () => navigate(`/recipes/${r.id}?tab=history`) },
            !r.is_example && { label: 'Errors and blocked', onClick: () => navigate(`/recipes/${r.id}?tab=errors`) },
            !r.is_example && { label: 'Enrol', onClick: () => onEnrol(r) },
            { label: r.is_example ? 'Copy to My recipes' : 'Duplicate', onClick: () => onDuplicate(r) },
            'divider',
            { label: 'Delete', danger: true, onClick: () => onDelete(r) },
          ]} />
          <Button size="sm" variant="primary" onClick={() => onRun(r)}>Review and run</Button>
        </div>
      </div>
    </Card>
  );
}

// ================================================================= Main RecipesPage

function parseRecipesHash() {
  if (typeof window === 'undefined') return {};
  const raw = (window.location.hash || '').replace(/^#\/?/, '');
  const parts = raw.split('?')[0].split('/').filter(Boolean);
  if (parts[0] !== 'recipes') return {};
  if (parts[1] === 'runs') {
    return { sub: 'runs', runId: parts[2] || null };
  }
  if (parts[1] === 'one-shots') return { sub: 'one-shots', runId: null };
  if (parts[1] === 'automations') return { sub: 'recipes', runId: null }; // an old address
  if (parts[1]) return { sub: 'editor', recipeId: parts[1], runId: null };
  return { sub: 'recipes', runId: null };
}

export default function RecipesPage({ id, tab, initialTab, runId }) {
  const session = useSession();
  const [hashState, setHashState] = useState(parseRecipesHash);
  const [search, setSearch] = useState('');
  const [quickRecipe, setQuickRecipe] = useState(null);
  useNewLink('recipe', () => setQuickRecipe({}));
  const [unsavedDraft, setUnsavedDraft] = useState(()=>{
    const q=hashQuery();
    if (!(id === 'new' && q.once)) return null;
    const typeLabel = q.once === 'new' ? 'Record' : `${q.once[0].toUpperCase()}${q.once.slice(1).replaceAll('-', ' ')}`;
    const today = new Date().toISOString().slice(0, 10);
    return { ...blankRecipe(), is_one_shot: true, name: `${typeLabel} - ${today}`,
      attached_record_type: q.once === 'new' ? null : q.once, attached_record_id: q.target || null };
  });
  const [runModal, setRunModal] = useState(null);
  const [enrolling, setEnrolling] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);

  useEffect(() => {
    const onHash = () => setHashState(parseRecipesHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const resolvedRunId = runId || hashState.runId || null;
  const effectiveId = (id === 'automations' ? null : id) ?? hashState.recipeId ?? null;
  const activeTabProp = tab || initialTab || null;

  const isRunsTab = !resolvedRunId && (effectiveId === 'runs' || hashState.sub === 'runs' || activeTabProp === 'runs');
  const isOneShotsTab = !resolvedRunId && (effectiveId === 'one-shots' || hashState.sub === 'one-shots' || activeTabProp === 'one-shots');
  const isEditor = !resolvedRunId && Boolean(effectiveId && !['runs', 'one-shots'].includes(effectiveId));
  const showLibrary = session.status === 'ready' && session.isOwner && !resolvedRunId && !isEditor && !isRunsTab && !isOneShotsTab;

  const recipesLoad = useLoad(
    () => (showLibrary ? api.get('/api/recipes') : Promise.resolve([])),
    `recipes:${showLibrary}`,
  );
  const killSwitchLoad = useLoad(
    () => (session.status === 'ready' ? api.get('/api/settings/kill-switch') : Promise.resolve({ enabled: false })),
    `kill-switch:${session.status}`,
  );

  const toggleKillSwitch = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const current = killSwitchLoad.data || {};
      const next = await api.put('/api/settings/kill-switch', {
        enabled: !current.enabled,
        reason: !current.enabled ? 'Paused from Recipes page' : '',
      });
      killSwitchLoad.setData(next);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  };

  const seedExamples = async () => {
    setBusy(true);
    setActionError(null);
    try {
      await api.post('/api/recipes/seed-examples', {});
      await recipesLoad.reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = async (r) => {
    setActionError(null);
    try {
      const updated = await api.put(`/api/recipes/${r.id}`, { ...r, enabled: !r.enabled });
      recipesLoad.setData((list) => (list || []).map((x) => (x.id === r.id ? updated : x)));
    } catch (e) {
      setActionError(e);
    }
  };

  const [duplicating, setDuplicating] = useState(null);
  const duplicateRecipe = async (r) => {
    if (!r.is_example) return setDuplicating(r);
    setBusy(true);
    setActionError(null);
    try {
      const created = await cloneRecipe(r);
      await recipesLoad.reload();
      if (created?.id) navigate(`/recipes/${created.id}`);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  };

  const deleteRecipe = async (r) => {
    if (!(await confirmDialog({
      title: 'Delete recipe',
      message: `Delete "${r.name}"? Existing run histories remain in the audit log.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setActionError(null);
    try {
      await api.del(`/api/recipes/${r.id}`);
      recipesLoad.setData((list) => (list || []).filter((x) => x.id !== r.id));
    } catch (e) {
      setActionError(e);
    }
  };

  const allRecipes = recipesLoad.data || [];

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRecipes.filter((r) => {
      if (r.is_one_shot) return false;
      if (!q) return true;
      return [r.name, r.description, r.attached_record_type].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [allRecipes, search]);

  const myRecipes = useMemo(() => filteredRecipes.filter((r) => !r.is_example), [filteredRecipes]);
  const [samplesOpen, setSamplesOpen] = useKept('recipes:samples', false); // closed until you open it (F-404)
  const showSamples = samplesOpen || !!search.trim(); // a search shows what it found
  const sampleRecipes = useMemo(() => filteredRecipes.filter((r) => r.is_example), [filteredRecipes]);

  const ticked = useTicked([...myRecipes, ...(showSamples ? sampleRecipes : [])].map((r) => r.id));
  const deleteTicked = async () => {
    setBusy(true);
    setActionError(null);
    try {
      const result = await deleteRecipes(allRecipes.filter((r) => ticked.ids.includes(r.id)), 'recipe');
      if (!result) return;
      await recipesLoad.reload();
      ticked.set(result.failed);
      setActionError(result.error);
    } finally { setBusy(false); }
  };

  const killEnabled = Boolean(killSwitchLoad.data?.enabled);

  return (
    <RequireServer title="Recipes">
      <div className="space-y-3 sm:space-y-4">
        <PageHeader
          title="Recipes"
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              {!killEnabled && !isEditor && !resolvedRunId && <SafetyGatePill />}
              <Button size="sm" variant={killEnabled ? 'danger' : 'secondary'} disabled={busy || !killSwitchLoad.data} onClick={toggleKillSwitch}>
                <span className={cx('h-2 w-2 rounded-full', !killSwitchLoad.data ? 'bg-muted' : killEnabled ? 'bg-rose-600' : 'bg-emerald-600')} />
                {killSwitchLoad.error ? 'Status unavailable' : !killSwitchLoad.data ? 'Checking status…' : killEnabled ? 'Resume automations' : 'Pause all automations'}
              </Button>
            </div>
          }
        />

        {killEnabled && (
          <Notice tone="danger">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <strong>Global kill switch is active.</strong> All outbound calls, SMS, emails, and commits are paused.
                {killSwitchLoad.data?.reason && <span className="ml-1">Reason: {killSwitchLoad.data.reason}</span>}
              </div>
              <Button size="sm" variant="primary" disabled={busy} onClick={toggleKillSwitch}>Resume automations</Button>
            </div>
          </Notice>
        )}

        <ErrorNotice error={killSwitchLoad.error} onRetry={killSwitchLoad.reload} />
        <ErrorNotice error={actionError} />

        {/* View switcher */}
        {resolvedRunId ? (
          <RunTimelineView runId={resolvedRunId} />
        ) : isEditor ? (
          <RecipeEditorView
            key={`${effectiveId}:${unsavedDraft ? 'draft' : 'saved'}`}
            recipeId={effectiveId}
            initialDraft={effectiveId === 'new' ? unsavedDraft : null}
            onSaved={(saved) => {
              setUnsavedDraft(null);
              if (effectiveId === 'new' && saved?.id) navigate(`/recipes/${saved.id}`);
            }}
            onOpenRun={(rid) => navigate(`/recipes/runs/${rid}`)}
          />
        ) : isOneShotsTab ? (
          <OneShotsView onOpenRun={(rid) => navigate(`/recipes/runs/${rid}`)} />
        ) : isRunsTab ? (
          <RunsListView />
        ) : (
          <div className="space-y-3 sm:space-y-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <Input
                type="search"
                aria-label="Search recipes"
                placeholder="Search recipes by name or description…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full sm:max-w-xs"
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => { setUnsavedDraft(blankRecipe()); navigate('/recipes/new'); }}>Visual builder</Button>
                <Button size="sm" disabled={busy} onClick={() => navigate("/recipes/new?draft=ai")}>Draft with AI</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={seedExamples}>Add sample recipes</Button>
                <Button size="sm" variant="primary" onClick={() => setQuickRecipe({})}>New recipe</Button>
              </div>
            </div>

            <ErrorNotice error={recipesLoad.error} onRetry={recipesLoad.reload} />

            {recipesLoad.loading ? (
              <Loading />
            ) : filteredRecipes.length === 0 ? (
              <EmptyState
                title={allRecipes.length === 0 ? 'No recipes yet' : 'No matching recipes'}
                body={
                  allRecipes.length === 0
                    ? 'Create a recipe of emails, AI calls, conditions, and waits — or seed sample recipes to explore.'
                    : 'Try clearing your search.'
                }
              />
            ) : (
              <div className="space-y-5">
                <TickedBar ticked={ticked} busy={busy} total={myRecipes.length + (showSamples ? sampleRecipes.length : 0)} onDelete={deleteTicked}>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={async () => {
                      const folder = await promptDialog({
                        title: 'Move to folder',
                        label: 'Folder name',
                        hint: 'Leave blank to remove from folder.',
                        optional: true,
                        confirmLabel: 'Move',
                      });
                      if (folder === null) return;
                      try {
                        await api.post('/api/recipes/bulk-move', { recipeIds: ticked.ids, folder });
                        ticked.clear();
                        recipesLoad.reload();
                      } catch (e) {
                        setActionError(e);
                      }
                    }}
                  >
                    Move to folder
                  </Button>
                </TickedBar>
                {/* F-119: My recipes */}
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Heading as="h2">My recipes ({myRecipes.length})</Heading>
                  </div>
                  {myRecipes.length === 0 ? (
                    <Card>
                      <p className="text-xs text-muted">
                        No custom recipes yet. Click <strong>+ New recipe</strong>, open the <strong>Visual builder</strong>, or copy a sample recipe below.
                      </p>
                    </Card>
                  ) : (
                    <div className="grid gap-2">
                      {myRecipes.map((r) => (
                        <RecipeListCard
                          key={r.id}
                          r={r}
                          ticked={ticked}
                          busy={busy}
                          onEdit={(item) => (isSequence(item) ? setQuickRecipe(item) : navigate(`/recipes/${item.id}`))}
                          onToggle={toggleEnabled}
                          onRun={(item) => setRunModal({ recipeId: item.id })}
                          onEnrol={setEnrolling}
                          onDuplicate={duplicateRecipe}
                          onDelete={deleteRecipe}
                        />
                      ))}
                    </div>
                  )}
                </section>

                {/* F-119: Sample recipes (disabled by default) */}
                {sampleRecipes.length > 0 && (
                  <section className="space-y-2">
                    <Heading as="h2" info="Off until you enable one. Copy a sample to My recipes to change it.">
                      <button type="button" aria-expanded={showSamples} onClick={() => setSamplesOpen(!samplesOpen)} className="flex items-center gap-1.5 text-left">
                        <Caret open={showSamples} />Sample recipes ({sampleRecipes.length})
                      </button>
                    </Heading>
                    {showSamples && <div className="grid gap-2">
                      {sampleRecipes.map((r) => (
                        <RecipeListCard
                          key={r.id}
                          r={r}
                          ticked={ticked}
                          busy={busy}
                          onEdit={(item) => (isSequence(item) ? setQuickRecipe(item) : navigate(`/recipes/${item.id}`))}
                          onToggle={toggleEnabled}
                          onRun={(item) => setRunModal({ recipeId: item.id })}
                          onEnrol={setEnrolling}
                          onDuplicate={duplicateRecipe}
                          onDelete={deleteRecipe}
                        />
                      ))}
                    </div>}
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        {quickRecipe && (
          <SequenceBuilder
            recipe={quickRecipe.id ? quickRecipe : null}
            onClose={() => setQuickRecipe(null)}
            onSaved={() => { setQuickRecipe(null); recipesLoad.reload(); }}
          />
        )}
        {duplicating && <DuplicateRecipe recipe={duplicating} onClose={() => setDuplicating(null)} onDone={recipesLoad.reload} />}
        {enrolling && <EnrolRecords recipe={enrolling} onClose={() => setEnrolling(null)} onDone={recipesLoad.reload} />}
        {runModal && (
          <StartRunModal
            recipeId={runModal.recipeId}
            onClose={() => setRunModal(null)}
            onStarted={(res) => {
              setRunModal(null);
              const rid = res?.run?.id || res?.id;
              if (rid) navigate(`/recipes/runs/${rid}`);
            }}
          />
        )}
      </div>
    </RequireServer>
  );
}

