// Shared notification item type definitions and helpers used by both the server and UI.

export const NOTIFICATION_GROUPS = [
  { id: 'comms', label: 'Urgent & communications' },
  { id: 'schedule', label: 'Tasks & schedule' },
  { id: 'portfolio', label: 'Portfolio & finance' },
  { id: 'automation', label: 'Deals & automation' },
];

export const NOTIFICATION_TYPES = [
  {
    id: 'approval',
    label: 'Pending approvals',
    shortLabel: 'Approval',
    description: 'Proposals waiting for your approve or reject decision (emails, recipes, edits, and invoices).',
    group: 'comms',
    ownerOnly: true,
    tone: 'warning',
  },
  {
    id: 'email_urgent',
    label: 'Urgent emails',
    shortLabel: 'Urgent email',
    description: 'Incoming emails flagged as urgent that have not yet been marked done or ignored.',
    group: 'comms',
    ownerOnly: true,
    tone: 'danger',
  },
  {
    id: 'email_attention',
    label: 'Emails needing reply',
    shortLabel: 'Email',
    description: 'Open incoming emails flagged as needing attention or a reply.',
    group: 'comms',
    ownerOnly: true,
    tone: 'warning',
  },
  {
    id: 'email_reminder',
    label: 'Email reminders',
    shortLabel: 'Reminder',
    description: 'Emails you chose to be reminded about, once the time arrives.',
    group: 'comms',
    ownerOnly: true,
    tone: 'accent',
  },
  {
    id: 'email_new',
    label: 'New emails',
    shortLabel: 'Email',
    description: 'Unread incoming emails that have not yet been read, archived, or ignored.',
    group: 'comms',
    ownerOnly: true,
    tone: 'accent',
  },
  {
    id: 'whatsapp_new',
    label: 'WhatsApp messages',
    shortLabel: 'WhatsApp',
    description: 'Unread incoming WhatsApp messages waiting to be reviewed or replied to.',
    group: 'comms',
    ownerOnly: true,
    tone: 'accent',
  },
  {
    id: 'call_action',
    label: 'Calls needing action',
    shortLabel: 'Call action',
    description: 'Unread calls marked urgent, with action items, voicemails, or missed and failed calls.',
    group: 'comms',
    ownerOnly: true,
    tone: 'danger',
  },
  {
    id: 'call_transcript',
    label: 'New call transcripts',
    shortLabel: 'Transcript',
    description: 'Unread calls with a new transcript ready to review in Calls Inbox.',
    group: 'comms',
    ownerOnly: true,
    tone: 'accent',
  },
  {
    id: 'sms_new', label:'New SMS', shortLabel:'SMS', description:'Unread incoming text messages.', group:'comms', ownerOnly:true, tone:'accent',
  },
  {
    id: 'call_new',
    label: 'New calls',
    shortLabel: 'Call',
    description: 'Unread calls in Calls Inbox without action items or a transcript yet.',
    group: 'comms',
    ownerOnly: true,
    tone: 'accent',
  },
  {
    id: 'task_due',
    label: 'Tasks due today & overdue',
    shortLabel: 'Task due',
    description: 'Open project tasks due today or overdue.',
    group: 'schedule',
    ownerOnly: false,
    tone: 'warning',
  },
  {
    id: 'viewing_upcoming',
    label: 'Upcoming viewings & events',
    shortLabel: 'Calendar',
    description: 'Scheduled viewings and calendar events happening today or tomorrow.',
    group: 'schedule',
    ownerOnly: true,
    tone: 'accent',
  },
  {
    id: 'follow_up',
    label: 'Contact follow-ups due',
    shortLabel: 'Follow-up',
    description: 'Contacts due today or overdue for a follow-up.',
    group: 'schedule',
    ownerOnly: false,
    tone: 'neutral',
  },
  {
    id: 'compliance',
    label: 'Compliance due or missing',
    shortLabel: 'Compliance',
    description: 'Missing certificates or compliance checks due soon (Settings › Notifications sets how soon).',
    group: 'portfolio',
    ownerOnly: false,
    tone: 'danger',
  },
  {
    id: 'statement_draft',
    label: 'Agent statements to review',
    shortLabel: 'Statement',
    description: 'Letting agent statements waiting to be checked and posted.',
    group: 'portfolio',
    ownerOnly: true,
    tone: 'warning',
  },
  {
    id: 'scan',
    label: 'Scans to check',
    shortLabel: 'Scan',
    description: 'Photos and files that have been read and are waiting for you to save or remove.',
    group: 'comms',
    ownerOnly: true,
    tone: 'warning',
  },
  {
    id: 'email_unsent',
    label: 'Approved emails not sent',
    shortLabel: 'Not sent',
    description: 'An email you approved that n8n or Hermes has not reported as sent.',
    group: 'comms',
    ownerOnly: true,
    tone: 'danger',
  },
  {
    id: 'backup_late',
    label: 'Backups',
    shortLabel: 'Backup',
    description: 'No backup of the server has finished lately (Settings › Notifications sets how many days).',
    group: 'automation',
    ownerOnly: true,
    tone: 'danger',
  },
  {
    id: 'agent_watch',
    label: 'Questions for letting agents',
    shortLabel: 'Agent',
    description: 'Missing rent, wrong fees, double charges, slow repairs and late statements, and questions with no answer.',
    group: 'portfolio',
    ownerOnly: true,
    tone: 'warning',
  },
  {
    id: 'rental_rule',
    label: 'Rental rules',
    shortLabel: 'Rental rule',
    description: 'Landlord register deadlines, pet requests, rent increases and papers tenants must have.',
    group: 'portfolio',
    tone: 'warning',
  },
  {
    id: 'empty_visit',
    label: 'Empty properties to visit',
    shortLabel: 'Visit',
    description: 'A property with no active tenancy is due a visit to check its condition (Settings › Notifications sets how often).',
    group: 'portfolio',
    tone: 'warning',
  },
  {
    id: 'maintenance',
    label: 'Repairs that need you',
    shortLabel: 'Repair',
    description: 'A followed repair has a question only you can answer, such as an invoice above the quote.',
    group: 'portfolio',
    tone: 'warning',
  },
  {
    id: 'payment_missing',
    label: 'Agent payments not in the bank',
    shortLabel: 'Payment',
    description: 'Letting agent statements whose payment has not reached the entity’s bank account.',
    group: 'portfolio',
    ownerOnly: true,
    tone: 'danger',
  },
  {
    id: 'renewal_due',
    label: 'Loans, insurance & filings due',
    shortLabel: 'Renewal',
    description: 'Upcoming loan fixed-rate or term ends, insurance renewals, tenancy alerts, and company filings.',
    group: 'portfolio',
    ownerOnly: false,
    tone: 'warning',
  },
  {
    id: 'recipe_attention',
    label: 'Recipe runs needing review',
    shortLabel: 'Recipe',
    description: 'Automated recipe runs awaiting approval or flagged by AI review.',
    group: 'automation',
    ownerOnly: true,
    tone: 'warning',
  },
  {
    id: 'opportunity_new',
    label: 'New deal opportunities',
    shortLabel: 'Opportunity',
    description: 'Newly discovered listings waiting for review in Opportunities.',
    group: 'automation',
    ownerOnly: true,
    tone: 'accent',
  },
];

export const NOTIFICATION_TYPE_BY_ID = Object.fromEntries(
  NOTIFICATION_TYPES.map((t) => [t.id, t]),
);

export const NOTIFICATION_TYPE_IDS = NOTIFICATION_TYPES.map((t) => t.id);

export const NOTIFICATION_TYPE_SET = new Set(NOTIFICATION_TYPE_IDS);

export const MESSAGE_GROUP_THRESHOLD = 3;

export const MESSAGE_SERVICE_BY_TYPE = {
  email_urgent: 'email',
  email_attention: 'email',
  email_reminder: 'email',
  email_new: 'email',
  email_unsent: 'email',
  whatsapp_new: 'whatsapp',
  call_action: 'calls',
  call_transcript: 'calls',
  call_new: 'calls', sms_new: 'sms',
};

/** Returns 'email' | 'whatsapp' | 'calls' for message-channel notifications, or null otherwise. */
export function messageServiceOf(type) {
  return MESSAGE_SERVICE_BY_TYPE[type] || null;
}

/** True when a notification belongs to email, WhatsApp, or calls (including grouped updates). */
export function isMessageNotification(item) {
  return Boolean(item && (item.service || messageServiceOf(item.type)));
}

/** Returns the notification types visible to a user based on role. */
export function availableNotificationTypes(isOwner = true) {
  return NOTIFICATION_TYPES.filter((t) => isOwner || !t.ownerOnly);
}

/** Sanitises a list of disabled notification type IDs into a deduplicated valid array. */
export function normalizeDisabledNotificationTypes(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !NOTIFICATION_TYPE_SET.has(item)) continue;
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/** Formats an ISO timestamp into a concise UK relative or short date-time label. */
export function formatNotificationTime(iso, nowMs = Date.now()) {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.round((nowMs - ts) / 1000);
  if (diffSec < 60 && diffSec >= -60) return 'Just now';
  if (diffSec >= 60 && diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec >= 3600 && diffSec < 6 * 3600) return `${Math.floor(diffSec / 3600)}h ago`;

  const d = new Date(ts);
  const now = new Date(nowMs);
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const yesterday = new Date(nowMs - 86400000);
  const isYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Today, ${time}`;
  if (isYesterday) return `Yesterday, ${time}`;
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}
