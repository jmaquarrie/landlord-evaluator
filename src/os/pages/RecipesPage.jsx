import SequenceBuilder, { TimelineStep } from '../components/SequenceBuilder.jsx';
import { registerDates, isSequence, sequenceFields, sequenceProblem } from '../../lib/sequence.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  Modal,
  Notice,
  Select,
  Tag,
  TextArea,
  TextInput,
  Toggle,
  cx,
} from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer, Table } from '../components.jsx';
import { useSession } from '../session.jsx';

const LONDON_TZ = 'Europe/London';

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
  { id: 'calling_hours', title: 'Calling hours enforced (Europe/London)', detail: 'Outbound calls only run inside your configured call hours and permitted weekdays.' },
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
    type: 'email.send',
    category: 'communicate',
    label: 'Send email',
    description: 'Send an email via Hermes or mock mail.',
    icon: stepSvg(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>),
    defaultConfig: { account: 'personal', to: '{{item.email}}', subject: '', body: '' },
  },
  {
    type: 'sms.send',
    category: 'communicate',
    label: 'Send SMS',
    description: 'Send a text message via Twilio or mock SMS.',
    icon: stepSvg(<path d="M4 5h16v11H8l-4 4V5Z" />),
    defaultConfig: { to: '{{item.phone}}', body: '' },
  },
  {
    type: 'call.outbound',
    category: 'communicate',
    label: 'Place AI phone call',
    description: 'Call a contact with mandatory AI disclosure and structured extraction.',
    icon: stepSvg(<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9 11a16 16 0 0 0 4 4l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2.9Z" />),
    defaultConfig: { to: '{{item.phone}}', contactName: '{{item.name}}', purpose: '', goal: '', maxMinutes: 6 },
  },
  {
    type: 'notify',
    category: 'communicate',
    label: 'Push notification',
    description: 'Send a summary alert to the owner via ntfy.',
    icon: stepSvg(<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></>),
    defaultConfig: { title: '', message: '', priority: 'default' },
  },
  {
    type: 'wait.delay',
    category: 'flow',
    label: 'Wait / delay',
    description: 'Pause execution for a number of minutes, hours, or days.',
    icon: stepSvg(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
    defaultConfig: { hours: 24 },
  },
  {
    type: 'wait.event',
    category: 'flow',
    label: 'Wait for reply or event',
    description: 'Pause until an email reply, SMS reply, or call finishes, with a timeout route.',
    icon: stepSvg(<><path d="M12 6v6l4 2" /><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v5h-5" /></>),
    defaultConfig: { eventKind: 'email_reply', timeoutHours: 48 },
  },
  {
    type: 'branch',
    category: 'flow',
    label: 'Branch / condition',
    description: 'Route to different steps based on previous outputs or inputs.',
    icon: stepSvg(<><circle cx="6" cy="6" r="2" /><circle cx="18" cy="6" r="2" /><circle cx="18" cy="18" r="2" /><path d="M8 6h8M6 8v4a4 4 0 0 0 4 4h6" /></>),
    defaultConfig: { rules: [{ label: 'Matches condition', field: '', op: 'equals', value: '', next: '' }], defaultNext: '' },
  },
  {
    type: 'approval.ask',
    category: 'human',
    label: 'Ask owner approval',
    description: 'Pause and ask the owner to approve, reject, or pick an option.',
    icon: stepSvg(<><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>),
    defaultConfig: { title: 'Approve next action', summary: '', kind: 'other', timeoutHours: 48, options: [] },
  },
  {
    type: 'calendar.tentative',
    category: 'human',
    label: 'Create tentative calendar hold',
    description: 'Hold a tentative slot on personal or work calendar pending confirmation.',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>),
    defaultConfig: { calendar: 'personal', title: '', startAt: '', endAt: '' },
  },
  {
    type: 'calendar.confirm',
    category: 'human',
    label: 'Confirm calendar booking',
    description: 'Mark a tentative calendar hold as confirmed (should follow approval).',
    icon: stepSvg(<><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18M9 15l2 2 4-4" /></>),
    defaultConfig: { eventId: '', confirmationRef: '' },
  },
  {
    type: 'property.log',
    category: 'records',
    label: 'Log to property file',
    description: 'Write a note, quote, or outcome to the property timeline.',
    icon: stepSvg(<><path d="m3 11 9-7 9 7" /><path d="M5 10v10h14V10" /></>),
    defaultConfig: { propertyId: '{{inputs.property}}', entryType: 'note', text: '' },
  },
  {
    type: 'ai.extract',
    category: 'records',
    label: 'AI extract / summarise',
    description: 'Use NectarOS AI to compare quotes, extract fields, or draft a summary.',
    icon: stepSvg(<path d="M12 3l2.2 5.3L20 10l-5.3 2.2L12 18l-2.2-5.3L4 10l5.3-2.2L12 3Z" />),
    defaultConfig: { prompt: '', input: '' },
  },
];

function stepMeta(type) {
  const normalized = {
    email: 'email.send',
    sms: 'sms.send',
    call: 'call.outbound',
    'call.place': 'call.outbound',
    'wait.duration': 'wait.delay',
    wait: 'wait.delay',
    'calendar.hold': 'calendar.tentative',
    'calendar.book': 'calendar.confirm',
  }[type] || type;
  return STEP_TYPES.find((s) => s.type === normalized) || {
    type,
    category: 'records',
    label: type || 'Custom step',
    description: 'Custom recipe step',
    icon: stepSvg(<circle cx="12" cy="12" r="4" />),
    defaultConfig: {},
  };
}

function stepTheme(type) {
  const t = String(type || '');
  if (t.startsWith('research')) {
    return {
      iconBox: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-500/20',
      tagTone: 'purple',
    };
  }
  if (t === 'email.send' || t === 'email' || t === 'sms.send' || t === 'sms' || t === 'notify') {
    return {
      iconBox: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-500/20',
      tagTone: 'info',
    };
  }
  if (t.startsWith('wait')) {
    return {
      iconBox: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-500/20',
      tagTone: 'warning',
    };
  }
  if (t === 'call.place' || t === 'call.outbound' || t === 'call') {
    return {
      iconBox: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20',
      tagTone: 'success',
    };
  }
  if (t === 'ai.decide' || t === 'ai.extract' || t === 'branch') {
    return {
      iconBox: 'bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-500/20',
      tagTone: 'purple',
    };
  }
  if (t === 'approval.ask') {
    return {
      iconBox: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-500/20',
      tagTone: 'danger',
    };
  }
  return {
    iconBox: 'bg-teal-soft text-teal ring-1 ring-inset ring-teal/20',
    tagTone: 'accent',
  };
}

function SafetyGatePill({ className }) {
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-teal-soft px-2 py-0.5 text-[11px] font-medium text-teal ring-1 ring-inset ring-teal/20', className)}>
      <svg viewBox="0 0 20 20" className="h-3 w-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 2.5 4 5v4.5c0 3.7 2.5 6.8 6 8 3.5-1.2 6-4.3 6-8V5l-6-2.5Z" />
        <path d="m7.5 10 1.7 1.7 3.3-3.4" />
      </svg>
      Safety gate active
    </span>
  );
}

function StepConnector({ onInsert, top = true, bottom = true, label = 'Insert step' }) {
  return (
    <div className="flex flex-col items-center">
      {top && <span className="h-2.5 w-px bg-line" aria-hidden="true" />}
      <button
        type="button"
        onClick={onInsert}
        title={label}
        aria-label={label}
        className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-white text-sm font-semibold leading-none text-muted shadow-card transition hover:border-teal hover:bg-teal-soft hover:text-teal sm:h-6 sm:w-6"
      >
        +
      </button>
      {bottom && <span className="h-2.5 w-px bg-line" aria-hidden="true" />}
    </div>
  );
}

function summariseTrigger(trigger) {
  if (!trigger || !trigger.kind || trigger.kind === 'manual') return 'Manual start';
  if (trigger.kind === 'schedule') return `Schedule: ${trigger.cron || '0 9 * * 1'}`;
  if (trigger.kind === 'relativeDate') {
    const days = Number(trigger.offsetDays ?? 0);
    const dir = days < 0 ? `${Math.abs(days)} days before` : days > 0 ? `${days} days after` : 'on';
    return `Date trigger: ${dir} ${registerDates[trigger.source] || trigger.field || 'due date'}`;
  }
  if (trigger.kind === 'inboundCall') return `Inbound call${trigger.match?.intent ? ` (${trigger.match.intent})` : ''}`;
  if (trigger.kind === 'inboundEmail') return `Inbound email${trigger.match?.subjectContains ? ` ("${trigger.match.subjectContains}")` : ''}`;
  return String(trigger.kind);
}

function stepRefLabel(id, steps) {
  if (!id) return null;
  const found = (steps || []).find((s) => s.id === id);
  return found ? `${found.label || found.id} (${found.id})` : `${id} (missing)`;
}

function summariseStep(step, allSteps) {
  const cfg = step.config || {};
  const loop = step.forEach ? ` for each item in ${step.forEach}` : '';
  switch (step.type) {
    case 'email.send':
    case 'email':
      return `Email ${cfg.to || 'recipient'}${loop}${cfg.subject ? ` — "${cfg.subject}"` : ''}`;
    case 'sms.send':
    case 'sms':
      return `Send SMS to ${cfg.to || 'recipient'}${loop}`;
    case 'call.place':
    case 'call.outbound':
    case 'call':
      return `Call ${cfg.contactName || cfg.to || 'contact'}${loop}${cfg.purpose ? ` about "${cfg.purpose}"` : ''}`;
    case 'notify':
      return `Notify owner: ${cfg.title || cfg.message || 'push alert'}`;
    case 'wait.duration':
    case 'wait.delay':
    case 'wait': {
      const mins = Number(cfg.minutes || 0);
      const hrs = Number(cfg.hours || 0);
      const days = Number(cfg.days || 0);
      if (days) return `Wait ${days} day${days === 1 ? '' : 's'}`;
      if (hrs) return `Wait ${hrs} hour${hrs === 1 ? '' : 's'}`;
      if (mins) return `Wait ${mins} minute${mins === 1 ? '' : 's'}`;
      return 'Wait before continuing';
    }
    case 'wait.event': {
      const dur = cfg.timeoutDays
        ? `${cfg.timeoutDays} day${cfg.timeoutDays === 1 ? '' : 's'}`
        : cfg.timeoutHours
          ? `${cfg.timeoutHours} hours`
          : `${cfg.timeoutMinutes || 60} mins`;
      const kind = (cfg.eventKind || 'reply').replace(/_/g, ' ');
      const next = step.onSuccess || step.next ? `then go to ${stepRefLabel(step.onSuccess || step.next, allSteps)}` : 'then continue';
      return `Wait up to ${dur} for ${kind}, ${next}`;
    }
    case 'branch': {
      const count = (cfg.rules || []).length;
      return `Check ${count} branch rule${count === 1 ? '' : 's'} and route accordingly`;
    }
    case 'approval.ask':
      return `Ask owner to approve: "${cfg.title || step.label || 'next step'}"`;
    case 'calendar.tentative':
    case 'calendar.hold':
      return `Hold tentative ${cfg.calendar || 'personal'} calendar slot${cfg.title ? ` for "${cfg.title}"` : ''}`;
    case 'calendar.confirm':
    case 'calendar.book':
      return 'Confirm calendar booking';
    case 'property.log':
      return `Log ${cfg.entryType || 'note'} to property file`;
    case 'ai.extract':
      return `AI extract / summarise${cfg.prompt ? `: "${String(cfg.prompt).slice(0, 60)}"` : ''}`;
    default:
      return step.label || step.type;
  }
}

function isCommitStep(step) {
  if (!step) return false;
  if (step.type === 'calendar.confirm' || step.type === 'calendar.book') return true;
  if (step.requiresCommit || step.config?.commits) return true;
  return false;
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
      const targets = [];
      if (s.next) targets.push(s.next);
      if (s.onSuccess) targets.push(s.onSuccess);
      if (s.onTimeout) targets.push(s.onTimeout);
      if (s.onExpired) targets.push(s.onExpired);
      if (s.onRejected) targets.push(s.onRejected);
      if (s.type === 'branch') {
        for (const r of s.config?.rules || []) if (r.next) targets.push(r.next);
        if (s.config?.defaultNext) targets.push(s.config.defaultNext);
      }
      // Sequential fallthrough if no explicit routing stops it
      if (!s.next && !s.onSuccess && s.type !== 'branch' && idx + 1 < steps.length) {
        targets.push(steps[idx + 1].id);
      }
      for (const t of targets) {
        if (!ids.has(t)) {
          errors.push({ stepId: s.id, message: `Step "${s.label || s.id}" routes to missing step "${t}".` });
        } else if (!reachable.has(t)) {
          queue.push(t);
        }
      }
    }
  }

  for (const s of steps) {
    if (s.id && !reachable.has(s.id)) {
      warnings.push({ stepId: s.id, message: `Step "${s.label || s.id}" (${s.id}) is unreachable from the start.` });
    }
    if (s.type === 'wait.event') {
      const cfg = s.config || {};
      if (!cfg.timeoutMinutes && !cfg.timeoutHours && !cfg.timeoutDays) {
        errors.push({ stepId: s.id, message: `Wait step "${s.label || s.id}" must set a timeout.` });
      }
    }
    if (s.type === 'wait.delay') {
      const cfg = s.config || {};
      if (!cfg.minutes && !cfg.hours && !cfg.days && !cfg.until) {
        warnings.push({ stepId: s.id, message: `Delay step "${s.label || s.id}" has no duration set.` });
      }
    }
    if (s.type === 'branch') {
      const rules = s.config?.rules || [];
      for (const r of rules) {
        if (r.next && !ids.has(r.next)) {
          errors.push({ stepId: s.id, message: `Branch rule "${r.label || r.value}" points to missing step "${r.next}".` });
        }
      }
      if (s.config?.defaultNext && !ids.has(s.config.defaultNext)) {
        errors.push({ stepId: s.id, message: `Branch default route points to missing step "${s.config.defaultNext}".` });
      }
    }
    if (s.config?.bypassSafety || s.config?.skipDisclosure || s.config?.ignoreDoNotCall) {
      errors.push({ stepId: s.id, message: `Safety bypass flags are forbidden on "${s.label || s.id}".` });
    }
  }

  // Check unguarded commits: commit step without any preceding approval.ask
  let unguardedCommitStepId = null;
  for (let i = 0; i < steps.length; i++) {
    if (isCommitStep(steps[i])) {
      const hasEarlierApproval = steps.slice(0, i).some((prev) => prev.type === 'approval.ask');
      if (!hasEarlierApproval) {
        unguardedCommitStepId = steps[i].id;
        warnings.push({
          stepId: steps[i].id,
          code: 'unguarded_commit',
          message: `Commit step "${steps[i].label || steps[i].id}" has no preceding approval step.`,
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
    label: target ? `Approve: ${target.label || target.id}` : 'Owner approval',
    config: {
      title: target ? `Approve ${target.label || target.id}` : 'Approve booking / commitment',
      summary: 'Review details before confirming.',
      kind: 'other',
      timeoutHours: 48,
      options: [],
    },
    ...(target ? { onSuccess: target.id } : {}),
  };

  // Rewire explicit references pointing directly to targetStepId so they route through approval
  if (target) {
    for (const s of steps) {
      if (s.next === target.id) s.next = approvalId;
      if (s.onSuccess === target.id) s.onSuccess = approvalId;
    }
  }
  steps.splice(insertAt, 0, approvalStep);
  return { ...recipe, steps };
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
    trigger: { kind: 'manual' },
    inputs: [],
    limits: {
      maxSpendGBP: 0,
      mayCommit: false,
      maxCallsPerRun: 5,
      maxCallMinutes: 8,
      expiresAfterDays: 14,
      callHours: { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] },
    },
    steps: [],
    tags: [],
  };
}

// ================================================================= StartRunModal

export function StartRunModal({ recipeId: initialRecipeId, initialInputs = {}, record, onClose, onStarted }) {
  const history = useLoad(() => record ? api.get('/api/runs', {
    recordType: initialInputs.recordType, recordId: record.id, limit: 5,
  }) : Promise.resolve([]), record?.id);
  const [building, setBuilding] = useState(false);
  const recipesLoad = useLoad(() => api.get('/api/recipes'), 'start-run-recipes');
  const contactsLoad = useLoad(() => api.get('/api/contacts', { limit: 200 }).catch(() => []), 'start-run-contacts');


  const recipes = useMemo(() => (recipesLoad.data || []).filter(r => initialRecipeId || r.enabled), [recipesLoad.data, initialRecipeId]);
  const [selectedId, setSelectedId] = useState(initialRecipeId || '');
  useEffect(() => {
    if (initialRecipeId) setSelectedId(initialRecipeId);
    else if (!selectedId && recipes.length) setSelectedId(recipes[0].id);
  }, [initialRecipeId, recipes, selectedId]);

  const recipe = useMemo(() => recipes.find((r) => r.id === selectedId) || null, [recipes, selectedId]);

  const needsProperties = recipe?.inputs?.some(f => f.type === 'property');
  const propsLoad = useLoad(() => needsProperties ? api.get('/api/properties', {sort:'name', limit:200}) : Promise.resolve([]), needsProperties);
  const [editingRecipient, setEditingRecipient] = useState(false);
  const [inputs, setInputs] = useState(() => ({ ...initialInputs }));
  const [limits, setLimits] = useState({});
  const [mockScenario, setMockScenario] = useState('booked');
  const [manualContact, setManualContact] = useState({ name: '', email: '', phone: '' });
  const [contactFilter, setContactFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!recipe) return;
    setEditingRecipient(false);
    const nextInputs = { ...initialInputs };
    const linked = contactsLoad.data?.find(c => c.id === initialInputs.contactId);
    const fields = sequenceFields(record || linked);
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
    const propInput = (recipe?.inputs || []).find((i) => i.type === 'property');
    if (propInput && inputs[propInput.key]) {
      const val = inputs[propInput.key];
      return typeof val === 'object' ? val.id : val;
    }
    return undefined;
  }, [initialInputs.propertyId, recipe, inputs]);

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
      const payload = dryRun
        ? { inputs, limits: tightenedLimits, mockScenario, ...(resolvedPropertyId ? { propertyId: resolvedPropertyId } : {}) }
        : { inputs, limits: tightenedLimits, dryRun: false, ...(resolvedPropertyId ? { propertyId: resolvedPropertyId } : {}) };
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
            <input
              type="search"
              placeholder="Filter contacts…"
              value={contactFilter}
              onChange={(e) => setContactFilter(e.target.value)}
              className="h-7 rounded border border-line bg-white px-2 text-xs"
            />
          </div>
          <div className="max-h-36 space-y-1 overflow-y-auto rounded border border-line bg-white p-2">
            {filtered.length === 0 ? (
              <p className="text-xs text-muted">No saved contacts match.</p>
            ) : (
              filtered.map((c) => (
                <label key={c.id} className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-xs hover:bg-paper">
                  <span className="flex items-center gap-2 min-w-0">
                    <input type="checkbox" checked={selectedIds.has(c.id)} onChange={() => toggleContact(c)} className="accent-teal" />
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
                  <button type="button" aria-label={`Remove ${m.name}`} className="ml-1" onClick={() => setVal(selectedList.filter((x) => x.id !== m.id))}>×</button>
                </Tag>
              ))}
            </div>
          )}
          <div className="grid gap-1.5 sm:grid-cols-4">
            <input placeholder="Name" value={manualContact.name} onChange={(e) => setManualContact({ ...manualContact, name: e.target.value })} className="h-8 rounded border border-line bg-white px-2 text-xs" />
            <input placeholder="Email" value={manualContact.email} onChange={(e) => setManualContact({ ...manualContact, email: e.target.value })} className="h-8 rounded border border-line bg-white px-2 text-xs" />
            <input placeholder="Phone" value={manualContact.phone} onChange={(e) => setManualContact({ ...manualContact, phone: e.target.value })} className="h-8 rounded border border-line bg-white px-2 text-xs" />
            <Button size="sm" onClick={addManual}>+ Add contact</Button>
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
            <Button size="sm" onClick={() => setVal([...slots, { label: '' }])}>+ Add slot</Button>
          </div>
          {slots.map((s, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                value={typeof s === 'string' ? s : s.label ?? ''}
                placeholder="e.g. Tue 23 Dec, 10:00–12:00"
                onChange={(e) => {
                  const next = [...slots];
                  next[idx] = { ...(typeof s === 'object' ? s : {}), label: e.target.value };
                  setVal(next);
                }}
                className="h-8 flex-1 rounded-md border border-line bg-white px-2.5 text-sm"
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

  if (building) return <SequenceBuilder record={record} onClose={() => setBuilding(false)} onSaved={saved => {
    recipesLoad.setData(list => [...(list || []),saved]);
    setSelectedId(saved.id);
    setBuilding(false);
  }}/>;
  const simple = isSequence(recipe);
  const problem = sequenceProblem(recipe, inputs);
  const showFields = !simple || editingRecipient || !!problem;
  const preview = value => value.replace(/\{\{inputs\.([\w-]+)\}\}/g, (_,key) => inputs[key] || '['+key+']');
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
          <Button variant="secondary" onClick={() => submit(true)} disabled={busy || !recipe || !!problem || contactsLoad.loading}>
            {busy ? 'Running…' : 'Dry run'}
          </Button>
          <Button variant="primary" onClick={() => submit(false)} disabled={busy || !recipe || !!problem || contactsLoad.loading}>
            {busy ? 'Starting…' : 'Start live run'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ErrorNotice error={error || recipesLoad.error || propsLoad.error || history.error} />
        {history.data?.length > 0 && <details>
          <summary className="cursor-pointer text-sm">Recent runs on this record</summary>
          {history.data.map(run => <a key={run.id} className="block text-sm text-teal" href={'#/recipes/runs/'+run.id}>
            {run.recipe_name} · {run.dry_run ? 'Test · ' : ''}{run.status}
          </a>)}
        </details>}
        {record && <Button variant="accent" onClick={() => setBuilding(true)} disabled={recipesLoad.loading}>+ New sequence</Button>}
        {!initialRecipeId && recipes.length > 0 && (
          <Select
            label="Recipe"
            value={selectedId}
            onChange={setSelectedId}
            options={recipes.map((r) => ({ value: r.id, label: `${r.name} (v${r.version})` }))}
          />
        )}
        {recipesLoad.loading && !recipe ? (
          <Loading />
        ) : !recipe ? (
          <Notice>No enabled recipes found.</Notice>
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
                <div className="space-y-3">
                  {recipe.inputs.map(renderInputField)}
                </div>
              </div>
            )}

            {simple && <>
              {problem && <Notice>{problem}</Notice>}
              <ol>{recipe.steps.filter(s => s.type !== 'approval.ask').map(({id,type,config}) =>
                <TimelineStep key={id} type={type}>
                  <div className="break-words px-3 py-2">
                    <strong>{type === 'wait.event' ? 'Stop on reply within '+config.timeoutDays+' day(s)' : type === 'wait.duration' ? summariseStep({type,config}, recipe.steps) : (type === 'call.place' ? 'Call ' : 'Email ') + preview(config.to)}</strong>
                    {config.subject && <p className="my-1 font-medium text-teal">{preview(config.subject)}</p>}
                    <div className="whitespace-pre-wrap text-muted">{preview(config.brief || config.body || '')}</div>
                  </div>
                </TimelineStep>)}</ol>
              <Notice>Each call and email needs approval. A dry run uses simulated providers.</Notice>
            </>}
            <details><summary className="cursor-pointer text-sm text-muted">Limits and simulation settings</summary>
            <div className="space-y-2 rounded-lg border border-line bg-paper/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted">Tighten-only limits</span>
                <span className="text-[11px] text-muted">Can only be equal to or stricter than the recipe defaults</span>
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
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Preview of first steps</div>
                <ol className="space-y-1.5">
                  {firstTwo.map((s, idx) => {
                    const meta = stepMeta(s.type);
                    const theme = stepTheme(s.type);
                    return (
                      <li key={s.id || idx} className="flex items-start gap-2.5 rounded-xl border border-line bg-white px-2.5 py-2 text-xs shadow-card">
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

            <div className="rounded-lg border border-teal/20 bg-teal-soft/40 p-3">
              <Select
                label="Dry-run mock scenario"
                hint="Only used when clicking Dry run — runs immediately with simulated replies and calls."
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

function DraftWithAiModal({ onClose, onDrafted }) {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const examples = [
    'Email 3 roofers for a quote on 12 Sample Street, wait 2 days for replies, call anyone who has not replied, then ask me to approve the best quote.',
    '14 days before a gas safety certificate expires, email the tenant and gas engineer with proposed timeslots, hold a tentative slot, and ask me to confirm.',
    'When a guest calls the cottage number asking about check-in or Wi-Fi, reply with property notes and log the call on the property file.',
  ];

  const submit = async (e) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const draft = await api.post('/api/recipes/draft-from-prompt', { prompt: prompt.trim() });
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
          AI generates a draft recipe for you to inspect and edit. Drafts are never saved or run automatically.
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
          <div className="flex flex-col gap-1.5">
            {examples.map((ex, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setPrompt(ex)}
                className="rounded-md border border-line bg-paper/60 px-2.5 py-1.5 text-left text-xs text-ink hover:border-teal hover:bg-white"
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

function StepPickerModal({ onPick, onClose }) {
  return (
    <Modal open wide title="Add step" onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      <div className="space-y-3.5">
        {STEP_CATEGORIES.map((cat) => (
          <div key={cat.id} className="space-y-1.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">{cat.label}</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {STEP_TYPES.filter((s) => s.category === cat.id).map((s) => {
                const theme = stepTheme(s.type);
                return (
                  <button
                    key={s.type}
                    type="button"
                    onClick={() => onPick(s)}
                    className="flex min-h-[52px] items-start gap-2.5 rounded-xl border border-line bg-white p-2.5 text-left shadow-card transition hover:border-teal/50 hover:shadow-card-hover"
                  >
                    <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', theme.iconBox)}>{s.icon}</span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-ink">{s.label}</div>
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

function StepConfigModal({ step, allSteps, inputsList, onSave, onClose }) {
  const [form, setForm] = useState(() => JSON.parse(JSON.stringify(step)));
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
    // Fallback: copy to clipboard or append to main body/message/text field
    const cfg = form.config || {};
    const fallbackKey = ['body', 'message', 'text', 'purpose', 'prompt', 'summary', 'subject', 'title'].find((k) => k in cfg);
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
    { value: '', label: 'Next step in sequence (or end)' },
    ...allSteps.filter((s) => s.id !== form.id).map((s) => ({ value: s.id, label: `${s.label || s.id} (${s.id})` })),
  ];

  const chips = [
    ...(inputsList || []).map((i) => ({ label: `inputs.${i.key}`, token: `{{inputs.${i.key}}}` })),
    { label: 'property.address', token: '{{property.address}}' },
    { label: 'item.name', token: '{{item.name}}' },
    { label: 'item.email', token: '{{item.email}}' },
    { label: 'item.phone', token: '{{item.phone}}' },
    { label: 'owner.name', token: '{{owner.name}}' },
    { label: 'now', token: '{{now}}' },
    ...earlierSteps.flatMap((s) => [
      { label: `steps.${s.id}.output`, token: `{{steps.${s.id}.output.summary}}` },
    ]),
  ];

  const cfg = form.config || {};
  const meta = stepMeta(form.type);

  return (
    <Modal
      open
      wide
      title={`Configure step: ${meta.label}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!String(form.id || '').trim()}
            onClick={() => onSave(form)}
          >
            Save step
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput
            label="Step ID"
            value={form.id}
            onChange={(v) => setForm({ ...form, id: v.replace(/\s+/g, '_') })}
          />
          <TextInput
            label="Label"
            placeholder={meta.label}
            value={form.label || ''}
            onChange={(v) => setForm({ ...form, label: v })}
          />
          <Select
            label="Step type"
            value={form.type}
            onChange={(v) => setForm({ ...form, type: v, config: { ...(stepMeta(v).defaultConfig || {}), ...(form.config || {}) } })}
            options={STEP_TYPES.map((t) => ({ value: t.type, label: t.label }))}
          />
        </div>

        <div className="rounded-lg border border-line bg-paper/50 p-2.5">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
            Insert template variable (click a field first, then click a chip)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <button
                key={c.token}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insertToken(c.token)}
                className="rounded-md border border-line bg-white px-2 py-0.5 font-mono text-[11px] text-teal hover:border-teal hover:bg-teal-soft/40"
              >
                {c.token}
              </button>
            ))}
          </div>
        </div>

        <TextInput
          label="Repeat for each item (optional)"
          placeholder="e.g. {{inputs.contacts}}"
          value={form.forEach || ''}
          onFocus={registerFocus('forEach', (v) => setForm((f) => ({ ...f, forEach: v })))}
          onChange={(v) => setForm({ ...form, forEach: v })}
        />

        {/* Type-specific configuration */}
        {(form.type === 'email.send' || form.type === 'email') && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Mail account"
                value={cfg.account || 'personal'}
                onChange={(v) => setCfg('account', v)}
                options={[{ value: 'personal', label: 'Personal' }, { value: 'work', label: 'Work' }]}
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
              rows={4}
              value={cfg.body || ''}
              onFocus={registerFocus('body', (v) => setCfg('body', v))}
              onChange={(v) => setCfg('body', v)}
            />
          </div>
        )}

        {(form.type === 'sms.send' || form.type === 'sms') && (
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

        {(form.type === 'call.outbound' || form.type === 'call') && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <Notice tone="neutral">
              Mandatory AI disclosure is always prepended automatically before the purpose/script.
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
            <TextInput
              label="Call purpose"
              value={cfg.purpose || ''}
              onFocus={registerFocus('purpose', (v) => setCfg('purpose', v))}
              onChange={(v) => setCfg('purpose', v)}
            />
            <TextArea
              label="Goal / questions to ask"
              rows={3}
              value={cfg.goal || ''}
              onFocus={registerFocus('goal', (v) => setCfg('goal', v))}
              onChange={(v) => setCfg('goal', v)}
            />
          </div>
        )}

        {form.type === 'notify' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput
                label="Notification title"
                value={cfg.title || ''}
                onFocus={registerFocus('title', (v) => setCfg('title', v))}
                onChange={(v) => setCfg('title', v)}
              />
              <Select
                label="Priority"
                value={cfg.priority || 'default'}
                onChange={(v) => setCfg('priority', v)}
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'default', label: 'Normal' },
                  { value: 'high', label: 'High' },
                  { value: 'urgent', label: 'Urgent' },
                ]}
              />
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

        {(form.type === 'wait.delay' || form.type === 'wait') && (
          <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
            <TextInput
              label="Days"
              type="number"
              min="0"
              value={cfg.days ?? ''}
              onChange={(v) => setCfg('days', v === '' ? undefined : Number(v))}
            />
            <TextInput
              label="Hours"
              type="number"
              min="0"
              value={cfg.hours ?? ''}
              onChange={(v) => setCfg('hours', v === '' ? undefined : Number(v))}
            />
            <TextInput
              label="Minutes"
              type="number"
              min="0"
              value={cfg.minutes ?? ''}
              onChange={(v) => setCfg('minutes', v === '' ? undefined : Number(v))}
            />
          </div>
        )}

        {form.type === 'wait.event' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <Select
                label="Event to wait for"
                value={cfg.eventKind || 'email_reply'}
                onChange={(v) => setCfg('eventKind', v)}
                options={[
                  { value: 'email_reply', label: 'Email reply' },
                  { value: 'sms_reply', label: 'SMS reply' },
                  { value: 'call_completed', label: 'Call completed' },
                  { value: 'webhook', label: 'External webhook' },
                ]}
              />
              <TextInput
                label="Timeout (hours)"
                type="number"
                min="1"
                value={cfg.timeoutHours ?? 48}
                onChange={(v) => setCfg('timeoutHours', v === '' ? '' : Number(v))}
              />
              <TextInput
                label="Match key (optional)"
                placeholder="e.g. threadId"
                value={cfg.matchKey || ''}
                onFocus={registerFocus('matchKey', (v) => setCfg('matchKey', v))}
                onChange={(v) => setCfg('matchKey', v)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="On event received (onSuccess)" value={form.onSuccess || ''} onChange={(v) => setForm({ ...form, onSuccess: v || undefined })} options={otherStepOptions} />
              <Select label="On timeout (onTimeout)" value={form.onTimeout || ''} onChange={(v) => setForm({ ...form, onTimeout: v || undefined })} options={otherStepOptions} />
            </div>
          </div>
        )}

        {form.type === 'branch' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">Branch rules (first match wins)</span>
              <Button
                size="sm"
                onClick={() => setCfg('rules', [...(cfg.rules || []), { label: '', field: '', op: 'equals', value: '', next: '' }])}
              >
                + Add rule
              </Button>
            </div>
            {(cfg.rules || []).map((r, i) => (
              <div key={i} className="grid gap-2 rounded border border-line bg-paper/40 p-2 sm:grid-cols-5">
                <input placeholder="Label" value={r.label || ''} onChange={(e) => {
                  const next = [...(cfg.rules || [])];
                  next[i] = { ...r, label: e.target.value };
                  setCfg('rules', next);
                }} className="h-8 rounded border border-line bg-white px-2 text-xs" />
                <input placeholder="Field e.g. {{steps.call.output.outcome}}" value={r.field || ''} onChange={(e) => {
                  const next = [...(cfg.rules || [])];
                  next[i] = { ...r, field: e.target.value };
                  setCfg('rules', next);
                }} className="h-8 rounded border border-line bg-white px-2 text-xs" />
                <select value={r.op || 'equals'} onChange={(e) => {
                  const next = [...(cfg.rules || [])];
                  next[i] = { ...r, op: e.target.value };
                  setCfg('rules', next);
                }} className="h-8 rounded border border-line bg-white px-2 text-xs">
                  <option value="equals">equals</option>
                  <option value="contains">contains</option>
                  <option value="gt">&gt;</option>
                  <option value="lt">&lt;</option>
                  <option value="exists">exists</option>
                </select>
                <input placeholder="Value" value={r.value ?? ''} onChange={(e) => {
                  const next = [...(cfg.rules || [])];
                  next[i] = { ...r, value: e.target.value };
                  setCfg('rules', next);
                }} className="h-8 rounded border border-line bg-white px-2 text-xs" />
                <div className="flex gap-1">
                  <select value={r.next || ''} onChange={(e) => {
                    const next = [...(cfg.rules || [])];
                    next[i] = { ...r, next: e.target.value };
                    setCfg('rules', next);
                  }} className="h-8 min-w-0 flex-1 rounded border border-line bg-white px-2 text-xs">
                    {otherStepOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  <button type="button" className="px-1.5 text-muted hover:text-rose-700" aria-label="Remove rule" onClick={() => setCfg('rules', (cfg.rules || []).filter((_, j) => j !== i))}>×</button>
                </div>
              </div>
            ))}
            <Select label="Default / fallback route" value={cfg.defaultNext || ''} onChange={(v) => setCfg('defaultNext', v)} options={otherStepOptions} />
          </div>
        )}

        {form.type === 'approval.ask' && (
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
                value={cfg.timeoutHours ?? 48}
                onChange={(v) => setCfg('timeoutHours', v === '' ? '' : Number(v))}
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
            <div className="grid gap-3 sm:grid-cols-3">
              <Select label="On approved (onSuccess)" value={form.onSuccess || ''} onChange={(v) => setForm({ ...form, onSuccess: v || undefined })} options={otherStepOptions} />
              <Select label="On rejected" value={form.onRejected || ''} onChange={(v) => setForm({ ...form, onRejected: v || undefined })} options={otherStepOptions} />
              <Select label="On expired (onExpired)" value={form.onExpired || ''} onChange={(v) => setForm({ ...form, onExpired: v || undefined })} options={otherStepOptions} />
            </div>
          </div>
        )}

        {(form.type === 'calendar.tentative' || form.type === 'calendar.hold') && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Select
                label="Calendar"
                value={cfg.calendar || 'personal'}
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
          </div>
        )}

        {(form.type === 'calendar.confirm' || form.type === 'calendar.book') && (
          <div className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
            <TextInput label="Calendar event ID" value={cfg.eventId || ''} onFocus={registerFocus('eventId', (v) => setCfg('eventId', v))} onChange={(v) => setCfg('eventId', v)} />
            <TextInput label="Confirmation reference" value={cfg.confirmationRef || ''} onFocus={registerFocus('confirmationRef', (v) => setCfg('confirmationRef', v))} onChange={(v) => setCfg('confirmationRef', v)} />
          </div>
        )}

        {form.type === 'property.log' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextInput label="Property ID" value={cfg.propertyId || ''} onFocus={registerFocus('propertyId', (v) => setCfg('propertyId', v))} onChange={(v) => setCfg('propertyId', v)} />
              <TextInput label="Entry type" value={cfg.entryType || 'note'} onChange={(v) => setCfg('entryType', v)} />
            </div>
            <TextArea label="Log text" rows={3} value={cfg.text || ''} onFocus={registerFocus('text', (v) => setCfg('text', v))} onChange={(v) => setCfg('text', v)} />
          </div>
        )}

        {form.type === 'ai.extract' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <TextArea label="AI prompt / instructions" rows={3} value={cfg.prompt || ''} onFocus={registerFocus('prompt', (v) => setCfg('prompt', v))} onChange={(v) => setCfg('prompt', v)} />
            <TextArea label="Input data template" rows={2} value={cfg.input || ''} onFocus={registerFocus('input', (v) => setCfg('input', v))} onChange={(v) => setCfg('input', v)} />
          </div>
        )}

        {/* Generic routing & retry */}
        <div className="grid gap-3 rounded-lg border border-line bg-paper/30 p-3 sm:grid-cols-3">
          <Select label="Next step" value={form.next || ''} onChange={(v) => setForm({ ...form, next: v || undefined })} options={otherStepOptions} />
          <TextInput
            label="Retry attempts"
            type="number"
            min="1"
            value={form.retry?.maxAttempts ?? 1}
            onChange={(v) => setForm({ ...form, retry: { ...(form.retry || {}), maxAttempts: Number(v) || 1 } })}
          />
          <TextInput
            label="Retry backoff (mins)"
            type="number"
            min="0"
            value={form.retry?.backoffMinutes ?? 15}
            onChange={(v) => setForm({ ...form, retry: { ...(form.retry || {}), backoffMinutes: Number(v) || 0 } })}
          />
        </div>
      </div>
    </Modal>
  );
}

// ================================================================= Recipe Editor View

function RecipeEditorView({ recipeId, initialDraft, onSaved, onOpenRun }) {
  const isNew = !recipeId || recipeId === 'new';
  const load = useLoad(
    () => (isNew ? Promise.resolve(initialDraft || blankRecipe()) : api.get(`/api/recipes/${recipeId}`)),
    `${recipeId || 'new'}:${initialDraft ? 'draft' : 'std'}`,
  );

  const [recipe, setRecipe] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [savedMsg, setSavedMsg] = useState('');
  const [validation, setValidation] = useState(null);
  const [pickerIndex, setPickerIndex] = useState(null);
  const [editingStepIdx, setEditingStepIdx] = useState(null);
  const [runTarget, setRunTarget] = useState(null);

  useEffect(() => {
    if (load.data) {
      setRecipe(JSON.parse(JSON.stringify(load.data)));
      setDirty(Boolean(initialDraft && isNew));
    }
  }, [load.data, initialDraft, isNew]);

  const updateRecipe = (fn) => {
    setRecipe((prev) => {
      const next = typeof fn === 'function' ? fn(prev) : { ...prev, ...fn };
      return next;
    });
    setDirty(true);
    setSavedMsg('');
  };

  // Live validation (server if saved, local fallback if unsaved or offline)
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
          const serverErrors = (res.errors || []).map((e) => (typeof e === 'string' ? { message: e } : e));
          const serverWarnings = (res.warnings || []).map((w) => (typeof w === 'string' ? { message: w } : w));
          setValidation({
            valid: res.valid ?? serverErrors.length === 0,
            errors: serverErrors.length ? serverErrors : local.errors,
            warnings: serverWarnings.length ? serverWarnings : local.warnings,
            unguardedCommitStepId: res.unguardedCommitStepId || local.unguardedCommitStepId,
          });
        })
        .catch(() => {
          if (live) setValidation(local);
        });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [recipe]);

  const save = async () => {
    if (!recipe) return null;
    setBusy(true);
    setError(null);
    setSavedMsg('');
    try {
      const saved = recipe.id
        ? await api.put(`/api/recipes/${recipe.id}`, recipe)
        : await api.post('/api/recipes', recipe);
      setRecipe(saved);
      setDirty(false);
      setSavedMsg(`Saved v${saved.version}`);
      onSaved?.(saved);
      return saved;
    } catch (e) {
      setError(e);
      return null;
    } finally {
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
      label: stepDef.label,
      config: JSON.parse(JSON.stringify(stepDef.defaultConfig || {})),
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

  const deleteStep = async (idx) => {
    const s = recipe.steps[idx];
    if (!(await confirmDialog({
      title: 'Delete step',
      message: `Remove step "${s.label || s.id}"?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    updateRecipe((prev) => ({ ...prev, steps: prev.steps.filter((_, j) => j !== idx) }));
  };

  if (load.loading && !recipe) return <Loading />;
  if (load.error && !recipe) return <ErrorNotice error={load.error} onRetry={load.reload} />;
  if (!recipe) return null;

  const steps = recipe.steps || [];
  const trigger = recipe.trigger || { kind: 'manual' };
  const limits = recipe.limits || {};
  const callHours = limits.callHours || { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] };

  return (
    <div className="space-y-2.5 pb-20 sm:space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href="#/recipes" className="inline-flex items-center gap-1 text-xs font-medium text-teal hover:underline">← Back to recipes</a>
        <div className="flex flex-wrap items-center gap-2">
          <SafetyGatePill />
          <Tag tone="accent">v{recipe.version || 1}{!recipe.id ? ' (unsaved)' : ''}</Tag>
          {savedMsg && <Tag tone="success">{savedMsg}</Tag>}
          <Toggle label="Enabled" checked={recipe.enabled !== false} onChange={(v) => updateRecipe((r) => ({ ...r, enabled: v }))} />
        </div>
      </div>

      <ErrorNotice error={error} />

      {/* Live Validation Bar */}
      {validation && (
        <div className={cx(
          'rounded-xl border px-3 py-2 text-xs shadow-card',
          validation.errors.length > 0
            ? 'border-rose-200 bg-rose-50 text-rose-800'
            : validation.warnings.length > 0
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-teal/20 bg-teal-soft text-teal',
        )}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              {validation.errors.length > 0
                ? `${validation.errors.length} validation error${validation.errors.length === 1 ? '' : 's'}`
                : validation.warnings.length > 0
                  ? `${validation.warnings.length} safety warning${validation.warnings.length === 1 ? '' : 's'}`
                  : 'Recipe checks passed'}
            </span>
            {validation.unguardedCommitStepId && (
              <Button
                size="sm"
                variant="accent"
                onClick={() => updateRecipe((r) => autoFixInsertApproval(r, validation.unguardedCommitStepId))}
              >
                Auto-fix: insert approval
              </Button>
            )}
          </div>
          {(validation.errors.length > 0 || validation.warnings.length > 0) && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
              {validation.errors.map((e, i) => <li key={`e-${i}`}>{e.message}</li>)}
              {validation.warnings.map((w, i) => <li key={`w-${i}`}>{w.message}</li>)}
            </ul>
          )}
        </div>
      )}

      {/* Recipe details & Trigger */}
      <Card title="Recipe details & trigger">
        <div className="space-y-2.5">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <TextInput label="Recipe name" value={recipe.name} onChange={(v) => updateRecipe((r) => ({ ...r, name: v }))} />
            <TextInput
              label="Tags (comma separated)"
              placeholder="maintenance, quotes, compliance"
              value={(recipe.tags || []).join(', ')}
              onChange={(v) => updateRecipe((r) => ({ ...r, tags: v.split(',').map((x) => x.trim()).filter(Boolean) }))}
            />
          </div>
          <TextArea label="Description" rows={2} value={recipe.description || ''} onChange={(v) => updateRecipe((r) => ({ ...r, description: v }))} />

          <div className="space-y-2.5 rounded-xl border border-line bg-paper/50 p-2.5">
            <div className="grid gap-2.5 sm:grid-cols-3">
              <Select
                label="Trigger"
                value={trigger.kind || 'manual'}
                onChange={(kind) => updateRecipe((r) => ({ ...r, trigger: { kind } }))}
                options={[
                  { value: 'manual', label: 'Manual start' },
                  { value: 'schedule', label: 'Schedule (cron)' },
                  { value: 'relativeDate', label: 'Relative to property/tenancy date' },
                  { value: 'inboundCall', label: 'Inbound call' },
                  { value: 'inboundEmail', label: 'Inbound email' },
                ]}
              />
              {trigger.kind === 'schedule' && (
                <TextInput
                  label="Cron expression"
                  placeholder="0 9 * * 1"
                  hint="e.g. 0 9 * * 1 (Mondays 09:00 Europe/London)"
                  value={trigger.cron || ''}
                  onChange={(cron) => updateRecipe((r) => ({ ...r, trigger: { ...trigger, cron } }))}
                />
              )}
              {trigger.kind === 'relativeDate' && (
                <>
                  <TextInput
                    label="Date field"
                    placeholder="gas_safety_due"
                    value={trigger.field || ''}
                    onChange={(field) => updateRecipe((r) => ({ ...r, trigger: { ...trigger, field } }))}
                  />
                  <TextInput
                    label="Offset days"
                    type="number"
                    hint="-30 = 30 days before"
                    value={trigger.offsetDays ?? -30}
                    onChange={(v) => updateRecipe((r) => ({ ...r, trigger: { ...trigger, offsetDays: Number(v) || 0 } }))}
                  />
                </>
              )}
              {trigger.kind === 'inboundCall' && (
                <TextInput
                  label="Match intent / number"
                  placeholder="guest_enquiry or cottageNumber"
                  value={trigger.match?.intent || ''}
                  onChange={(intent) => updateRecipe((r) => ({ ...r, trigger: { ...trigger, match: { ...(trigger.match || {}), intent } } }))}
                />
              )}
              {trigger.kind === 'inboundEmail' && (
                <TextInput
                  label="Subject contains"
                  placeholder="e.g. Viewing request"
                  value={trigger.match?.subjectContains || ''}
                  onChange={(subjectContains) => updateRecipe((r) => ({ ...r, trigger: { ...trigger, match: { ...(trigger.match || {}), subjectContains } } }))}
                />
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* Inputs panel */}
      <Card
        title="Inputs"
        subtitle="Fields prompted when someone starts this recipe"
        actions={
          <Button
            size="sm"
            onClick={() => updateRecipe((r) => ({
              ...r,
              inputs: [...(r.inputs || []), { key: `input_${(r.inputs || []).length + 1}`, label: 'New input', type: 'text', required: false }],
            }))}
          >
            + Add input
          </Button>
        }
      >
        {(recipe.inputs || []).length === 0 ? (
          <p className="text-xs text-muted">No inputs defined yet. Add inputs for properties, contacts, budgets, or timeslots.</p>
        ) : (
          <div className="space-y-2">
            {recipe.inputs.map((inp, idx) => (
              <div key={idx} className="grid items-end gap-2 rounded-xl border border-line bg-paper/40 p-2.5 sm:grid-cols-12">
                <TextInput
                  className="sm:col-span-3"
                  label="Key"
                  value={inp.key}
                  onChange={(key) => updateRecipe((r) => {
                    const next = [...r.inputs];
                    next[idx] = { ...inp, key: key.replace(/[^a-zA-Z0-9_]/g, '') };
                    return { ...r, inputs: next };
                  })}
                />
                <TextInput
                  className="sm:col-span-4"
                  label="Label"
                  value={inp.label}
                  onChange={(label) => updateRecipe((r) => {
                    const next = [...r.inputs];
                    next[idx] = { ...inp, label };
                    return { ...r, inputs: next };
                  })}
                />
                <Select
                  className="sm:col-span-3"
                  label="Type"
                  value={inp.type || 'text'}
                  onChange={(type) => updateRecipe((r) => {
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
                      onChange={(e) => updateRecipe((r) => {
                        const next = [...r.inputs];
                        next[idx] = { ...inp, required: e.target.checked };
                        return { ...r, inputs: next };
                      })}
                      className="h-4 w-4 accent-teal"
                    />
                    Required
                  </label>
                  <button
                    type="button"
                    aria-label={`Remove input ${inp.label}`}
                    className="min-h-[32px] rounded-md px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 sm:min-h-0"
                    onClick={() => updateRecipe((r) => ({ ...r, inputs: r.inputs.filter((_, j) => j !== idx) }))}
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Vertical step list */}
      <Card
        title="Automation flow"
        subtitle={`${steps.length} step${steps.length === 1 ? '' : 's'} · runs top-to-bottom`}
        actions={
          <Button size="sm" onClick={() => setPickerIndex(steps.length)}>+ Add step</Button>
        }
      >
        <div className="rounded-xl bg-paper/55 px-2.5 py-3 sm:px-4">
          {steps.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 py-3 text-center">
              <StepConnector top={false} bottom={false} onInsert={() => setPickerIndex(0)} label="Add first step" />
              <span className="text-xs text-muted">Click + to add your first automation step</span>
            </div>
          ) : (
            <div className="flex flex-col">
              <StepConnector top={false} bottom onInsert={() => setPickerIndex(0)} label="Insert step at start" />
              {steps.map((s, idx) => {
                const meta = stepMeta(s.type);
                const theme = stepTheme(s.type);
                const hasBranchRoutes = s.type === 'branch' || s.type === 'wait.event' || s.type === 'approval.ask';
                return (
                  <div key={`${s.id}-${idx}`} className="flex flex-col">
                    <div className="rounded-xl border border-line bg-white p-2.5 shadow-card transition hover:border-ink/20 sm:p-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <span className={cx('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', theme.iconBox)}>
                            {meta.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded bg-paper px-1 text-[10.5px] font-bold tabular-nums text-muted">
                                {idx + 1}
                              </span>
                              <span className="text-[13px] font-semibold leading-snug text-ink">{s.label || meta.label}</span>
                              <Tag tone={theme.tagTone} className="px-1.5 py-0 text-[10.5px]">{meta.label}</Tag>
                              <code className="rounded bg-paper px-1.5 py-0.5 text-[10.5px] text-muted">{s.id}</code>
                              {s.forEach && <Tag tone="accent" className="px-1.5 py-0 text-[10.5px]">Loop: {s.forEach}</Tag>}
                            </div>
                            <p className="mt-1 text-xs leading-snug text-muted">{summariseStep(s, steps)}</p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1 border-t border-line/70 pt-2 sm:border-t-0 sm:pt-0">
                          <Button size="sm" variant="ghost" aria-label="Move up" disabled={idx === 0} onClick={() => moveStep(idx, -1)}>↑</Button>
                          <Button size="sm" variant="ghost" aria-label="Move down" disabled={idx === steps.length - 1} onClick={() => moveStep(idx, 1)}>↓</Button>
                          <Button size="sm" onClick={() => setEditingStepIdx(idx)}>Configure</Button>
                          <Button size="sm" variant="danger" onClick={() => deleteStep(idx)}>Delete</Button>
                        </div>
                      </div>

                      {/* Crisp indented route pills */}
                      {(hasBranchRoutes || s.next) && (
                        <div className="mt-2 ml-3 flex flex-wrap gap-1.5 border-l-2 border-line pl-2.5 sm:ml-10">
                          {s.next && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-paper/80 px-2 py-0.5 text-[11px] text-ink">
                              <span className="font-semibold text-muted">Next →</span>
                              <span>{stepRefLabel(s.next, steps)}</span>
                            </span>
                          )}
                          {s.onSuccess && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/20 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-800">
                              <span className="font-semibold">onSuccess →</span>
                              <span>{stepRefLabel(s.onSuccess, steps)}</span>
                            </span>
                          )}
                          {s.onTimeout && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-900">
                              <span className="font-semibold">onTimeout →</span>
                              <span>{stepRefLabel(s.onTimeout, steps)}</span>
                            </span>
                          )}
                          {s.onExpired && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/25 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-900">
                              <span className="font-semibold">onExpired →</span>
                              <span>{stepRefLabel(s.onExpired, steps)}</span>
                            </span>
                          )}
                          {s.onRejected && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/20 bg-rose-50 px-2 py-0.5 text-[11px] text-rose-800">
                              <span className="font-semibold">onRejected →</span>
                              <span>{stepRefLabel(s.onRejected, steps)}</span>
                            </span>
                          )}
                          {s.type === 'branch' && (s.config?.rules || []).map((r, ri) => (
                            <span key={ri} className="inline-flex items-center gap-1 rounded-md border border-indigo-500/20 bg-indigo-50 px-2 py-0.5 text-[11px] text-indigo-800">
                              <span className="font-semibold">Rule ({r.label || `${r.field} ${r.op} ${r.value}`}) →</span>
                              <span>{stepRefLabel(r.next, steps) || '—'}</span>
                            </span>
                          ))}
                          {s.type === 'branch' && s.config?.defaultNext && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-paper/80 px-2 py-0.5 text-[11px] text-ink">
                              <span className="font-semibold text-muted">Default →</span>
                              <span>{stepRefLabel(s.config.defaultNext, steps)}</span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <StepConnector
                      top
                      bottom={idx < steps.length - 1}
                      onInsert={() => setPickerIndex(idx + 1)}
                      label={`Insert step after ${s.label || s.id}`}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      {/* Limits & Locked Safety Rules */}
      <div className="grid gap-2.5 lg:grid-cols-2">
        <Card title="Recipe limits" subtitle="Default safety bounds (can only be tightened per run)">
          <div className="space-y-2.5">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <TextInput
                label="Max spend (£)"
                type="number"
                min="0"
                value={limits.maxSpendGBP ?? 0}
                onChange={(v) => updateRecipe((r) => ({ ...r, limits: { ...(r.limits || {}), maxSpendGBP: Number(v) || 0 } }))}
              />
              <TextInput
                label="Max calls per run"
                type="number"
                min="0"
                value={limits.maxCallsPerRun ?? 5}
                onChange={(v) => updateRecipe((r) => ({ ...r, limits: { ...(r.limits || {}), maxCallsPerRun: Number(v) || 0 } }))}
              />
              <TextInput
                label="Max call minutes"
                type="number"
                min="1"
                value={limits.maxCallMinutes ?? 8}
                onChange={(v) => updateRecipe((r) => ({ ...r, limits: { ...(r.limits || {}), maxCallMinutes: Number(v) || 1 } }))}
              />
              <TextInput
                label="Expires after (days)"
                type="number"
                min="1"
                value={limits.expiresAfterDays ?? 14}
                onChange={(v) => updateRecipe((r) => ({ ...r, limits: { ...(r.limits || {}), expiresAfterDays: Number(v) || 1 } }))}
              />
            </div>
            <Toggle
              label="May commit (book slots or accept quotes after approval)"
              checked={Boolean(limits.mayCommit)}
              onChange={(mayCommit) => updateRecipe((r) => ({ ...r, limits: { ...(r.limits || {}), mayCommit } }))}
            />
            <div className="space-y-2 rounded-xl border border-line bg-paper/50 p-2.5">
              <div className="text-xs font-semibold text-ink">Allowed calling hours (Europe/London)</div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <TextInput
                  label="Start"
                  type="time"
                  value={callHours.start || '09:00'}
                  onChange={(start) => updateRecipe((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, start } } }))}
                />
                <TextInput
                  label="End"
                  type="time"
                  value={callHours.end || '18:00'}
                  onChange={(end) => updateRecipe((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, end } } }))}
                />
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {WEEKDAYS.map((d) => {
                  const on = (callHours.days || []).includes(d.value);
                  return (
                    <button
                      key={d.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        const cur = callHours.days || [];
                        const nextDays = on ? cur.filter((x) => x !== d.value) : [...cur, d.value];
                        updateRecipe((r) => ({ ...r, limits: { ...(r.limits || {}), callHours: { ...callHours, days: nextDays } } }));
                      }}
                      className={cx('min-h-[30px] rounded-md border px-2.5 py-1 text-xs font-medium transition sm:min-h-0', on ? 'border-ink bg-ink text-white' : 'border-line bg-white text-muted hover:text-ink')}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>

        <Card
          title="Locked safety rules"
          subtitle="Mandatory platform guards — cannot be disabled by any recipe"
          actions={<SafetyGatePill />}
        >
          <ul className="space-y-1.5 text-xs">
            {LOCKED_SAFETY_RULES.map((rule, i) => (
              <li key={rule.id} className="flex items-start gap-2 rounded-lg bg-paper/70 px-2.5 py-1.5">
                <span aria-hidden="true" className="mt-0.5 text-teal">🔒</span>
                <div className="min-w-0">
                  <div className="font-semibold text-ink">{i + 1}. {rule.title}</div>
                  <div className="text-muted">{rule.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {/* Sticky footer */}
      <div className="sticky bottom-2 z-20 flex flex-col gap-2 rounded-xl border border-line bg-white/95 px-3 py-2 shadow-float backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <div className="text-xs font-medium text-muted">
          {dirty ? 'Unsaved changes' : recipe.id ? `Saved as v${recipe.version}` : 'Draft not yet saved'}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || !recipe.id || dirty}
            title={dirty ? 'Save changes first before running' : undefined}
            onClick={() => setRunTarget({ id: recipe.id })}
          >
            Dry run
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || !recipe.id || dirty}
            title={dirty ? 'Save changes first before running' : undefined}
            onClick={() => setRunTarget({ id: recipe.id })}
          >
            Start run
          </Button>
          <Button size="sm" variant="primary" disabled={busy || !recipe.name?.trim()} onClick={save}>
            {busy ? 'Saving…' : recipe.id ? 'Save new version' : 'Save recipe'}
          </Button>
        </div>
      </div>

      {pickerIndex !== null && (
        <StepPickerModal onPick={(s) => insertStepAt(pickerIndex, s)} onClose={() => setPickerIndex(null)} />
      )}

      {editingStepIdx !== null && steps[editingStepIdx] && (
        <StepConfigModal
          step={steps[editingStepIdx]}
          allSteps={steps}
          inputsList={recipe.inputs || []}
          onClose={() => setEditingStepIdx(null)}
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

      {runTarget && (
        <StartRunModal
          recipeId={runTarget.id}
          onClose={() => setRunTarget(null)}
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
    <summary className="cursor-pointer font-medium text-teal">{ev.sync_approved_at ? 'Approved for sync · Edit times' : 'Review for calendar sync'}</summary>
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
  const load = useLoad(() => api.get(`/api/runs/${runId}`), `run:${runId}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [replyTarget, setReplyTarget] = useState(null);
  const [replyForm, setReplyForm] = useState({ from: '', subject: '', body: '' });
  const [expandedCalls, setExpandedCalls] = useState({});
  const [callDetail, setCallDetail] = useState(null);
  const [pickedChoice, setPickedChoice] = useState({});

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
  const activeStepRun = stepRuns.find((sr) => ['running', 'waiting', 'pending'].includes(sr.status));
  const isFinished = ['completed', 'failed', 'cancelled', 'expired'].includes(run?.status);
  const stepDef = (stepId) => recipe?.steps?.find((s) => s.id === stepId);
  const stepName = (stepId) => stepDef(stepId)?.label || stepId;

  return (
    <div className="space-y-2.5 sm:space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a href="#/recipes/runs" className="inline-flex items-center gap-1 text-xs font-medium text-teal hover:underline">← Back to runs</a>
        <Button size="sm" onClick={load.reload} disabled={busy}>Refresh</Button>
      </div>

      <ErrorNotice error={error || load.error} />

      <Card>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="font-display text-base font-bold text-ink sm:text-lg">{recipe?.name || run?.recipe_id}</h2>
              <Tag tone={RUN_STATUS_TONES[run?.status] || 'neutral'}>{run?.status}</Tag>
              <Tag>v{run?.recipe_version}</Tag>
              {run?.dry_run && <Tag tone="warning">Dry run{run.mock_scenario ? ` · ${run.mock_scenario}` : ''}</Tag>}
              <SafetyGatePill />
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              <span>Started: {formatLondonTime(run?.started_at)}</span>
              {nextWake && !isFinished && <span className="font-medium text-ink">Next wake: {formatLondonTime(nextWake)}</span>}
              {run?.expires_at && <span>Expires: {formatLondonTime(run.expires_at)}</span>}
              {run?.property_id && (
                <a href={`#/property/${run.property_id}`} className="font-medium text-teal hover:underline">Open property →</a>
              )}
              {run?.recipe_id && (
                <a href={`#/recipes/${run.recipe_id}`} className="font-medium text-teal hover:underline">Edit recipe →</a>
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
                <Button
                  size="sm"
                  disabled={busy || !activeStepRun || recipe?.steps?.some(s => s.id === activeStepRun.step_id && s.type === 'approval.ask')}
                  onClick={() => act(() => api.post(`/api/runs/${runId}/skip-step`, activeStepRun ? { stepRunId: activeStepRun.id } : {}))}
                >
                  Skip step
                </Button>
                <Button size="sm" disabled={busy} onClick={() => act(() => api.post(`/api/runs/${runId}/tick`, {}))}>
                  Tick scheduler now
                </Button>
                {run?.dry_run && (
                  <Button size="sm" variant="accent" disabled={busy} onClick={() => act(() => api.post(`/api/runs/${runId}/tick`, { advanceMinutes: 2880 }))}>
                    +2 days (test)
                  </Button>
                )}
                <Button size="sm" variant="danger" disabled={busy} onClick={cancelRun}>Cancel</Button>
              </>
            )}
          </div>
        </div>
        {!isFinished && (
          <p className="mt-2 text-[11.5px] text-muted">
            Cancelling stops future steps. Messages or calls already sent cannot be unsent.
          </p>
        )}
      </Card>

      {/* Inline Pending Approvals */}
      {approvals.length > 0 && (
        <Card title="Approvals" subtitle="Action required before the recipe proceeds">
          <div className="space-y-2">
            {approvals.map((a) => {
              const options = a.payload?.options || a.payload?.choices || [];
              const pending = a.status === 'pending';
              return (
                <div key={a.id} className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 sm:p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-semibold text-ink">{a.title}</div>
                    <Tag tone={a.status === 'pending' ? 'warning' : a.status === 'rejected' ? 'danger' : 'success'}>{a.status}</Tag>
                  </div>
                  {a.summary && <p className="text-xs leading-snug text-ink/90 sm:text-[13px]">{a.summary}</p>}
                  {pending && Array.isArray(options) && options.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {options.map((opt, idx) => {
                        const val = typeof opt === 'string' ? opt : opt.key || opt.value || opt.label;
                        const label = typeof opt === 'string' ? opt : opt.label || val;
                        const selected = pickedChoice[a.id] === val;
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setPickedChoice((p) => ({ ...p, [a.id]: val }))}
                            className={cx(
                              'min-h-[32px] rounded-lg border px-2.5 py-1 text-xs font-medium transition sm:min-h-0',
                              selected ? 'border-ink bg-ink text-white' : 'border-line bg-white text-ink hover:border-teal',
                            )}
                          >
                            {label}
                          </button>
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
              <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-paper/50 px-2.5 py-2 text-xs sm:text-[13px]">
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
              const dotTone = sr.status === 'succeeded' ? 'bg-emerald-600 ring-emerald-100' : sr.status === 'failed' ? 'bg-rose-600 ring-rose-100' : sr.status === 'waiting' ? 'bg-amber-500 ring-amber-100' : sr.status === 'running' ? 'bg-teal ring-teal-soft' : 'bg-muted/50 ring-paper';
              return (
                <div key={sr.id} className="relative space-y-2 rounded-xl border border-line bg-white p-2.5 shadow-card sm:p-3">
                  <span className={cx('absolute -left-4 top-3.5 h-2.5 w-2.5 -translate-x-[0.5px] rounded-full ring-2', dotTone)} aria-hidden="true" />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {meta && theme && (
                        <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-md', theme.iconBox)}>
                          {meta.icon}
                        </span>
                      )}
                      <span className="text-[13px] font-semibold text-ink">{stepName(sr.step_id)}</span>
                      <code className="rounded bg-paper px-1.5 py-0.5 text-[10.5px] text-muted">{sr.step_id}</code>
                      <Tag tone={STEP_STATUS_TONES[sr.status] || 'neutral'}>{sr.status}</Tag>
                      <Tag>Attempt #{sr.attempt || 1}</Tag>
                      {sr.item_index !== null && sr.item_index !== undefined && (
                        <Tag tone="accent">Item #{sr.item_index + 1}</Tag>
                      )}
                    </div>
                    <span className="text-[11.5px] tabular-nums text-muted">
                      {sr.finished_at ? formatLondonTime(sr.finished_at) : sr.started_at ? formatLondonTime(sr.started_at) : sr.wake_at ? `Wakes ${formatLondonTime(sr.wake_at)}` : ''}
                    </span>
                  </div>

                  {sr.error && <Notice tone="danger">{sr.error}</Notice>}

                  {sr.resolved_config && (
                    <details className="text-xs">
                      <summary className="cursor-pointer font-medium text-muted hover:text-ink">Resolved config</summary>
                      <pre className="mt-1 max-h-40 overflow-auto rounded-lg bg-paper p-2 font-mono text-[11px]">{JSON.stringify(sr.resolved_config, null, 2)}</pre>
                    </details>
                  )}

                  {sr.output && (
                    <details className="text-xs" open>
                      <summary className="cursor-pointer font-medium text-muted hover:text-ink">Output</summary>
                      <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-paper p-2 font-mono text-[11px]">{JSON.stringify(sr.output, null, 2)}</pre>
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
                        {em.direction === 'out' && (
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
                      <div className="text-[11px] text-muted">
                        From: {em.from_address} → To: {(em.to_addresses || []).join(', ')} · Thread: <code>{em.thread_id}</code>
                      </div>
                      <p className="whitespace-pre-wrap text-ink">{em.body}</p>
                      {replyTarget?.id === em.id && (
                        <form onSubmit={sendMockReply} className="mt-2 space-y-2 rounded-lg border border-teal/30 bg-white p-2.5">
                          <div className="font-semibold text-teal">Simulate inbound email reply</div>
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
                        {c.summary && <p className="text-ink">{c.summary}</p>}
                        {isOpen && (
                          <div className="space-y-2 border-t border-line pt-2">
                            {c.extracted && (
                              <div>
                                <div className="font-semibold text-muted">Extracted fields</div>
                                <pre className="mt-1 overflow-auto rounded-lg bg-white p-2 font-mono text-[11px]">{JSON.stringify(c.extracted, null, 2)}</pre>
                              </div>
                            )}
                            <div>
                              <div className="font-semibold text-muted">Transcript</div>
                              {Array.isArray(c.transcript) && c.transcript.length > 0 ? (
                                <ul className="mt-1 space-y-1 rounded-lg bg-white p-2">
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
          <ul className="divide-y divide-line text-xs sm:text-[13px]">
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
          <h2 className="text-[13px] font-semibold text-ink sm:text-sm">Audit log</h2>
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
  const [statusFilter, setStatusFilter] = useState('');
  const runsLoad = useLoad(() => api.get('/api/runs', statusFilter ? { status: statusFilter } : undefined), `runs:${statusFilter}`);

  const rows = runsLoad.data || [];

  return (
    <div className="space-y-2.5 sm:space-y-3">
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={() => setStatusFilter('')}
          className={cx('min-h-[30px] shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition sm:min-h-0', !statusFilter ? 'border-ink bg-ink text-white shadow-card' : 'border-line bg-white text-muted hover:text-ink')}
        >
          All
        </button>
        {RUN_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatusFilter(s)}
            className={cx('min-h-[30px] shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition sm:min-h-0', statusFilter === s ? 'border-ink bg-ink text-white shadow-card' : 'border-line bg-white text-muted hover:text-ink')}
          >
            {s.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      <ErrorNotice error={runsLoad.error} onRetry={runsLoad.reload} />

      <Card padded={false}>
        {runsLoad.loading ? (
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
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-ink">{r.recipe_name || r.recipe_id}</span>
                    <Tag>v{r.recipe_version}</Tag>
                    {r.dry_run && <Tag tone="warning">Dry run</Tag>}
                  </div>
                ),
              },
              { key: 'status', label: 'Status', render: (r) => <Tag tone={RUN_STATUS_TONES[r.status] || 'neutral'}>{r.status}</Tag> },
              { key: 'step', label: 'Current step', render: (r) => r.current_step_id ? <code className="text-xs">{r.current_step_id}</code> : '—' },
              { key: 'started', label: 'Started (London)', render: (r) => formatLondonTime(r.started_at) },
              {
                key: 'act',
                label: '',
                align: 'right',
                render: (r) => <a href={`#/recipes/runs/${r.id}`} className="text-xs font-medium text-teal hover:underline" onClick={(e) => e.stopPropagation()}>Open →</a>,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}

// ================================================================= Main RecipesPage

export default function RecipesPage({ id, runId }) {
  const session = useSession();
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [sequence, setSequence] = useState(null);
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [unsavedDraft, setUnsavedDraft] = useState(null);
  const [runModal, setRunModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);

  const showLibrary = session.status === 'ready' && session.isOwner && !id && !runId;
  const recipesLoad = useLoad(
    () => showLibrary ? api.get('/api/recipes') : Promise.resolve([]),
    `recipes:${showLibrary}`,
  );
  const killSwitchLoad = useLoad(
    () => (session.status === 'ready' ? api.get('/api/settings/kill-switch') : Promise.resolve({ enabled: false })),
    `kill-switch:${session.status}`,
  );

  // Support both <RecipesPage id="runs" runId="123" /> and direct runId prop
  const resolvedRunId = runId || null;
  const isRunsTab = id === 'runs' && !resolvedRunId;
  const isEditor = Boolean(id && id !== 'runs');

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

  const duplicateRecipe = async (r) => {
    setBusy(true);
    setActionError(null);
    try {
      const copy = {
        ...r,
        id: undefined,
        slug: r.slug ? `${r.slug}-copy-${Date.now().toString(36)}` : undefined,
        name: `${r.name} (copy)`,
        is_example: false,
      };
      const created = await api.post('/api/recipes', copy);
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
  const allTags = useMemo(() => {
    const s = new Set();
    for (const r of allRecipes) for (const t of r.tags || []) s.add(t);
    return [...s].sort();
  }, [allRecipes]);

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRecipes.filter((r) => {
      if (tagFilter && !(r.tags || []).includes(tagFilter)) return false;
      if (!q) return true;
      return [r.name, r.description, ...(r.tags || [])].some((x) => String(x || '').toLowerCase().includes(q));
    });
  }, [allRecipes, search, tagFilter]);

  const killEnabled = Boolean(killSwitchLoad.data?.enabled);

  return (
    <RequireServer title="Recipes">
      <div className="space-y-2.5 sm:space-y-3">
        <PageHeader
          title="Recipes"
          subtitle="Build sequences and review their progress."
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              {!killEnabled && <SafetyGatePill />}
              <button
                type="button"
                disabled={busy || !killSwitchLoad.data}
                onClick={toggleKillSwitch}
                className={cx(
                  'inline-flex h-8 min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold shadow-card transition sm:min-h-0',
                  killEnabled
                    ? 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100'
                    : 'border-line bg-white text-ink hover:bg-paper',
                )}
              >
                <span className={cx('h-2 w-2 rounded-full', !killSwitchLoad.data ? 'bg-muted' : killEnabled ? 'bg-rose-600' : 'bg-teal')} />
                {killSwitchLoad.error ? 'Status unavailable' : !killSwitchLoad.data ? 'Checking status…' : killEnabled ? 'Resume automations' : 'Pause all automations'}
              </button>
              <a
                href="#/settings/recipes"
                className="inline-flex h-8 min-h-[34px] items-center rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-teal shadow-card hover:bg-paper sm:min-h-0"
              >
                Settings →
              </a>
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

        {/* Sub-nav Tabs when at list level */}
        {!resolvedRunId && !isEditor && (
          <nav aria-label="Recipes sections" className="-mb-px flex gap-0.5 border-b border-line">
            <a
              href="#/recipes"
              aria-current={!isRunsTab ? 'page' : undefined}
              className={cx(
                'border-b-2 px-2.5 py-1.5 text-[13px] font-semibold transition',
                !isRunsTab ? 'border-teal text-ink' : 'border-transparent text-muted hover:text-ink',
              )}
            >
              Recipes
            </a>
            <a
              href="#/recipes/runs"
              aria-current={isRunsTab ? 'page' : undefined}
              className={cx(
                'border-b-2 px-2.5 py-1.5 text-[13px] font-semibold transition',
                isRunsTab ? 'border-teal text-ink' : 'border-transparent text-muted hover:text-ink',
              )}
            >
              Runs
            </a>
          </nav>
        )}

        {/* View switcher */}
        {resolvedRunId ? (
          <RunTimelineView runId={resolvedRunId} />
        ) : isEditor ? (
          <RecipeEditorView
            key={`${id}:${unsavedDraft ? 'draft' : 'saved'}`}
            recipeId={id}
            initialDraft={id === 'new' ? unsavedDraft : null}
            onSaved={(saved) => {
              setUnsavedDraft(null);
              if (id === 'new' && saved?.id) navigate(`/recipes/${saved.id}`);
            }}
            onOpenRun={(rid) => navigate(`/recipes/runs/${rid}`)}
          />
        ) : isRunsTab ? (
          <RunsListView />
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="search"
                  aria-label="Search recipes"
                  placeholder="Search recipes by name or tag…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-9 w-full rounded-lg border border-line bg-white px-2.5 text-[13px] placeholder:text-muted/70 focus:border-teal focus:outline-none focus:ring-2 focus:ring-teal-soft sm:h-8 sm:max-w-xs"
                />
                {allTags.length > 0 && (
                  <div className="no-scrollbar flex items-center gap-1 overflow-x-auto pb-0.5">
                    <button
                      type="button"
                      onClick={() => setTagFilter('')}
                      className={cx('min-h-[30px] shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium transition sm:min-h-0', !tagFilter ? 'border-ink bg-ink text-white shadow-card' : 'border-line bg-white text-muted hover:text-ink')}
                    >
                      All
                    </button>
                    {allTags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTagFilter(tagFilter === t ? '' : t)}
                        className={cx('min-h-[30px] shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium transition sm:min-h-0', tagFilter === t ? 'border-ink bg-ink text-white shadow-card' : 'border-line bg-white text-muted hover:text-ink')}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" onClick={() => setSequence({})}>+ New sequence</Button>
                <details><summary className="cursor-pointer text-sm">More options</summary>
                  <Button size="sm" disabled={busy} onClick={() => setDraftModalOpen(true)}>Draft advanced recipe with AI</Button>
                  <Button size="sm" disabled={busy} onClick={seedExamples}>Start from example</Button>
                  <Button size="sm" onClick={() => {setUnsavedDraft(blankRecipe()); navigate('/recipes/new');}}>Advanced builder</Button>
                </details>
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
                    ? 'Create a sequence of emails, AI calls and waits. You can also start from a contact or incoming email.'
                    : 'Try clearing your search or tag filter.'
                }
              />
            ) : (
              <div className="grid gap-2">
                {filteredRecipes.map((r) => (
                  <Card key={r.id}>
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <a href={`#/recipes/${r.id}`} onClick={isSequence(r) ? e => {e.preventDefault(); setSequence(r);} : undefined} className="font-display text-[15px] font-semibold text-ink hover:text-teal">
                            {r.name}
                          </a>
                          <Tag>v{r.version}</Tag>
                          {r.is_example && <Tag tone="accent">Example</Tag>}
                          {r.last_run?.status && (
                            <Tag tone={RUN_STATUS_TONES[r.last_run.status] || 'neutral'}>
                              Last run: {r.last_run.status}
                            </Tag>
                          )}
                          {(r.tags || []).map((t) => <Tag key={t}>{t}</Tag>)}
                        </div>
                        {r.description && <p className="text-xs leading-snug text-muted sm:text-[13px]">{r.description}</p>}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
                          {isSequence(r) ? <span>{r.steps.filter(s => s.type !== 'approval.ask').map(s => stepMeta(s.type).label).join(' → ')}</span> : <>
                          <span>{summariseTrigger(r.trigger)}</span>
                          <span>{(r.steps || []).length} step{(r.steps || []).length === 1 ? '' : 's'}</span></>}
                          {r.updated_at && <span>Updated {formatLondonTime(r.updated_at)}</span>}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 border-t border-line/70 pt-2 sm:justify-end sm:border-t-0 sm:pt-0">
                        <Toggle label="Enabled" checked={r.enabled !== false} onChange={() => toggleEnabled(r)} />
                        <Button size="sm" onClick={() => isSequence(r) ? setSequence(r) : navigate(`/recipes/${r.id}`)}>Edit</Button>
                        <Button size="sm" variant="accent" disabled={!r.enabled} onClick={() => setRunModal({ recipeId: r.id })}>Review and run</Button>

                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => duplicateRecipe(r)}>Duplicate</Button>
                        <Button size="sm" variant="danger" onClick={() => deleteRecipe(r)}>Delete</Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {sequence && <SequenceBuilder recipe={sequence.id ? sequence : null} onClose={() => setSequence(null)}
          onSaved={() => {setSequence(null); recipesLoad.reload();}}/>}
        {draftModalOpen && (
          <DraftWithAiModal
            onClose={() => setDraftModalOpen(false)}
            onDrafted={(draft) => {
              setDraftModalOpen(false);
              setUnsavedDraft({ ...blankRecipe(), ...draft, id: null });
              navigate('/recipes/new');
            }}
          />
        )}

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
