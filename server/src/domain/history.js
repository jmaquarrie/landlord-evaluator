// Unified system-wide Activity History feed.
// Merges audit_log (which already mirrors recipe_audit_events via writeRecipeAudit)
// and ai_usage into scannable 1-liners with expandable verbose descriptions, diffs,
// AI token/cost breakdowns, sanitised payloads, and direct record links.
import { isDeepStrictEqual } from 'node:util';
import { recordActivity } from './activity.js';

export const HISTORY_CATEGORIES = {
  ai: { id: 'ai', label: 'AI calls' },
  records: { id: 'records', label: 'Records & CRM' },
  comms: { id: 'comms', label: 'Calls & Email' },
  automation: { id: 'automation', label: 'Recipes & Approvals' },
  finance: { id: 'finance', label: 'Finance & Books' },
  analytics: { id: 'analytics', label: 'Reports & Dashboards' },
  system: { id: 'system', label: 'Settings & Auth' },
};

const SENSITIVE_KEY_RE = /pass(word)?|token|secret|api_?key|authorization|cookie|credential|transcript|recording_url|private_key/i;
const AI_ACTOR_RE = /^(ai|hermes|agent|assistant|claude|gpt|gemini|llm|n8n|automation)/i;
const AI_ACTIONS = new Set(['extract-invoice', 'extract-statement', 'classify', 'recipe_draft', 'ai_next_step']);
const SKIP_DIFF_KEYS = new Set(['updated_at', 'created_at']);

const RECORD_LABELS = {
  properties: 'property',
  property: 'property',
  deals: 'deal',
  deal: 'deal',
  contacts: 'contact',
  contact: 'contact',
  companies: 'company',
  company: 'company',
  projects: 'project',
  project: 'project',
  tasks: 'task',
  task: 'task',
  loans: 'loan',
  insurance: 'insurance policy',
  compliance: 'compliance item',
  tenancies: 'tenancy',
  viewings: 'viewing',
  entities: 'entity',
  entity: 'entity',
  people: 'person',
  attachments: 'attachment',
  storage: 'storage setting',
  feedback: 'feedback item',
  'rent-comparables': 'rent comparable',
  deal_candidates: 'deal candidate',
  emails: 'email',
  email: 'email',
  email_drafts: 'email draft',
  mail_sync: 'mail sync',
  approvals: 'approval',
  recipe: 'recipe',
  recipe_run: 'recipe run',
  recipes: 'recipe',
  recipe_calendar_events: 'calendar event',
  engagement: 'engagement plan',
  engagement_template: 'engagement template',
  workflows: 'workflow',
  ledger: 'ledger entry',
  bank_transaction: 'bank transaction',
  invoices: 'invoice',
  sales_invoices: 'invoice',
  invoice_senders: 'invoice sender',
  statements: 'statement',
  learned_wording: 'learned wording',
  valuations: 'valuation',
  'lived-in-periods': 'time lived there',
  'property-visits': 'property visit',
  'service-charges': 'service charge',
  goals: 'goal',
  project_budget_lines: 'budget line',
  custom_reports: 'custom report',
  custom_dashboards: 'custom dashboard',
  settings: 'setting',
  lists: 'list',
  templates: 'template',
  config: 'config',
  users: 'user',
  area_lookups: 'area lookup',
  call_records: 'call',
  call: 'call',
  notifications: 'notification',
  notification_settings: 'notification setting',
};

const AI_JOB_LABELS = {
  chat: 'AI chat',
  'ask-documents': 'Ask Docs',
  'statement-reader': 'Statement parser',
  'email-attention': 'Email triage',
  email_draft: 'Email draft',
  'extract-invoice': 'Invoice extraction',
  'email-sync': 'Mail sync',
  'deal-research': 'Deal research',
  recipe_draft: 'Recipe AI builder',
  recipe_stage_review: 'Recipe stage review',
  call_draft_script: 'Call script draft',
  call_refine_brief: 'Call brief refined',
  call_next_step: 'Call AI next step',
  email_next_step: 'Email AI next step',
  alert_email: 'Listing alert email',
  'engagement-template': 'Engagement template',
  'weekly-summary': 'Weekly summary',
  'month-so-far': 'Month so far, on Today', // no longer written (F-618), but older entries still name it
  'n8n-webhook': 'n8n AI webhook',
};

const VERB_PAST = {
  create: 'Created',
  update: 'Updated',
  delete: 'Deleted',
  archive: 'Archived',
  dismiss: 'Dismissed',
  restore: 'Restored',
  transfer: 'Transferred',
  purge: 'Purged',
  upsert: 'Saved',
  duplicate: 'Duplicated',
  propose: 'Requested',
  approve: 'Approved',
  reject: 'Rejected',
  done: 'Completed',
  failed: 'Failed',
  withdraw: 'Withdrew',
  start: 'Started',
  finish: 'Finished',
  receive: 'Received',
  clip: 'Clipped',
  draft: 'Drafted',
  import: 'Imported',
  classify: 'Classified',
  attach: 'Attached',
  detach: 'Detached',
  add_report: 'Added report to',
  remove_report: 'Removed report from',
  update_layout: 'Updated layout on',
  'extract-invoice': 'Extracted invoice',
  'extract-statement': 'Extracted statement',
  'discard-draft': 'Discarded draft',
  'bank-match': 'Matched bank line',
  'freeagent-disconnect': 'Disconnected FreeAgent on',
  create_version: 'Created version of',
  create_tasks: 'Added tasks to',
};

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
}

function humanizeToken(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'item';
  return s.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ');
}

function sentenceCase(raw) {
  const h = humanizeToken(raw);
  return h.charAt(0).toUpperCase() + h.slice(1);
}

function formatCompactValue(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return v.length > 160 ? `${v.slice(0, 160)}…` : v;
  try {
    const json = JSON.stringify(sanitizeValue(v));
    return json.length > 160 ? `${json.slice(0, 160)}…` : json;
  } catch {
    return String(v);
  }
}

export function sanitizeValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > 1000 ? `${value.slice(0, 1000)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= 4) return '[truncated]';
  if (Array.isArray(value)) {
    const capped = value.slice(0, 30).map((item) => sanitizeValue(item, depth + 1));
    if (value.length > 30) capped.push(`[+${value.length - 30} more]`);
    return capped;
  }
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(key)) out[key] = '[redacted]';
    else out[key] = sanitizeValue(val, depth + 1);
  }
  return out;
}

function formatUkTime(iso) {
  try {
    return new Date(iso).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(iso || '');
  }
}

function computeChanges(before, after) {
  if (!isPlainObject(before) || !isPlainObject(after)) return [];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changes = [];
  for (const key of keys) {
    if (changes.length >= 25) break;
    if (SKIP_DIFF_KEYS.has(key) || SENSITIVE_KEY_RE.test(key)) continue;
    const bVal = before[key];
    const aVal = after[key];
    if (isDeepStrictEqual(bVal, aVal)) continue;
    if ((key === 'custom' || key === 'data') && isPlainObject(bVal) && isPlainObject(aVal)) {
      const subKeys = [...new Set([...Object.keys(bVal), ...Object.keys(aVal)])];
      for (const sk of subKeys) {
        if (changes.length >= 25) break;
        if (SENSITIVE_KEY_RE.test(sk) || isDeepStrictEqual(bVal[sk], aVal[sk])) continue;
        changes.push({
          field: `${key}.${sk}`,
          before: formatCompactValue(bVal[sk]),
          after: formatCompactValue(aVal[sk]),
        });
      }
      continue;
    }
    changes.push({
      field: key,
      before: formatCompactValue(bVal),
      after: formatCompactValue(aVal),
    });
  }
  return changes;
}

function classifyAudit(row) {
  const rt = String(row.record_type || '').toLowerCase();
  const action = String(row.action || '').toLowerCase();

  if (rt === 'custom_reports' || rt === 'custom_dashboards') return 'analytics';
  if (
    rt === 'emails' || rt === 'email' || rt === 'email_drafts' || rt === 'mail_sync'
    || rt === 'call_records' || rt === 'call'
    || ((rt === 'recipe' || rt === 'recipe_run') && /^(call|email|sms)\./.test(action))
  ) {
    return 'comms';
  }
  if (
    rt === 'approvals' || rt === 'recipe' || rt === 'recipe_run' || rt === 'recipes'
    || rt === 'recipe_calendar_events' || rt === 'engagement' || rt === 'engagement_template'
    || rt === 'workflows'
  ) {
    return 'automation';
  }
  if (
    rt === 'ledger' || rt === 'bank_transaction' || rt === 'invoices' || rt === 'sales_invoices' || rt === 'invoice_senders' || rt === 'statements'
    || rt === 'learned_wording' || rt === 'valuations' || rt === 'goals' || rt === 'project_budget_lines'
    || action.startsWith('freeagent') || action === 'extract-invoice' || action === 'extract-statement' || action === 'bank-match'
  ) {
    return 'finance';
  }
  if (rt === 'settings' || rt === 'lists' || rt === 'templates' || rt === 'config' || rt === 'users' || rt === 'area_lookups') {
    return 'system';
  }
  return 'records';
}

function detectAuditAi(row) {
  const actor = String(row.actor || '');
  const action = String(row.action || '').toLowerCase();
  const after = isPlainObject(row.after) ? row.after : null;

  if (AI_ACTOR_RE.test(actor)) {
    return { usesAi: true, reason: `Performed by ${actor}` };
  }
  if (AI_ACTIONS.has(action)) {
    return { usesAi: true, reason: `AI-assisted action (${action})` };
  }
  if (after) {
    if (typeof after.source === 'string' && /^(ai|hermes|agent)$/i.test(after.source)) {
      return { usesAi: true, reason: `Source: ${after.source}` };
    }
    if (after.aiPowered === true) {
      return { usesAi: true, reason: 'Powered by AI model' };
    }
    if (typeof after.via === 'string' && /ai|hermes|agent|n8n/i.test(after.via)) {
      return { usesAi: true, reason: `Triggered via ${after.via}` };
    }
  }
  return { usesAi: false, reason: null };
}

function resolveRecordHref(recordType, recordId, after) {
  const rt = String(recordType || '').toLowerCase();
  const id = String(recordId || '').trim();
  const isSynthetic = !id || id === 'all' || id === 'bulk' || id === 'null' || id === 'undefined';

  if (rt === 'email_drafts') {
    return after?.email_id ? `#/email/${encodeURIComponent(after.email_id)}` : '#/email';
  }
  if (rt === 'recipe' || rt === 'recipes' || rt === 'recipe_run') return '#/recipes';
  if (rt === 'settings' || rt === 'lists' || rt === 'templates' || rt === 'config' || rt === 'users') return '#/settings';
  if (rt === 'finance' || rt === 'ledger' || rt === 'invoices' || rt === 'bank_transaction') return '#/finance';
  if (rt === 'mail_sync') return '#/email';
  if (rt === 'invoice_senders') return '#/settings/finance';
  if (isSynthetic) return null;

  const enc = encodeURIComponent(id);
  const map = {
    properties: `#/property/${enc}`,
    property: `#/property/${enc}`,
    deals: `#/deal/${enc}`,
    deal: `#/deal/${enc}`,
    projects: `#/project/${enc}`,
    project: `#/project/${enc}`,
    tasks: `#/tasks?task=${enc}`,
    task: `#/tasks?task=${enc}`,
    contacts: `#/contact/${enc}`,
    contact: `#/contact/${enc}`,
    companies: `#/company/${enc}`,
    company: `#/company/${enc}`,
    entities: `#/entity/${enc}`,
    entity: `#/entity/${enc}`,
    emails: `#/email/${enc}`,
    email: `#/email/${enc}`,
    statements: `#/statement/${enc}`,
    sales_invoices: `#/invoice/${enc}`,
    statement: `#/statement/${enc}`,
    custom_reports: `#/reports/${enc}`,
    custom_dashboards: `#/dashboards/${enc}`,
    call_records: `#/call/${enc}`,
    call: `#/call/${enc}`,
  };
  return map[rt] || null;
}

function extractLabel(after, before) {
  const candidates = [after, before].filter(isPlainObject);
  for (const obj of candidates) {
    const val = obj.name || obj.title || obj.subject || obj.address
      || (isPlainObject(obj.data) ? (obj.data.address || obj.data.name) : null)
      || obj.label || obj.email || obj.reference || obj.filename || obj.original_name;
    if (typeof val === 'string' && val.trim()) {
      const s = val.trim();
      return s.length > 80 ? `${s.slice(0, 80)}…` : s;
    }
  }
  return '';
}

export function formatAuditEvent(row) {
  const at = row.at instanceof Date ? row.at.toISOString() : String(row.at || '');
  const actor = String(row.actor || 'system');
  const action = String(row.action || 'action');
  const actionLower = action.toLowerCase();
  const recordType = String(row.record_type || 'record');
  const recordId = String(row.record_id || '');
  const after = isPlainObject(row.after) ? row.after : null;
  const before = isPlainObject(row.before) ? row.before : null;
  const category = classifyAudit(row);
  const aiDetect = detectAuditAi(row);
  const typeLabel = RECORD_LABELS[recordType.toLowerCase()] || humanizeToken(recordType);
  const label = extractLabel(after, before);
  const changes = computeChanges(before, after);

  let summary = '';
  if (actionLower === 'note' || actionLower === 'comment') {
    const txt = String(after?.text || after?.body || '').trim();
    const snippet = txt.length > 90 ? `${txt.slice(0, 90)}…` : txt;
    summary = `${actionLower === 'comment' ? 'Commented on' : 'Added note on'} ${typeLabel}${snippet ? `: "${snippet}"` : ''}`;
  } else if (actionLower === 'sign-in' || actionLower === 'sign-in-link' || actionLower === 'setup') {
    const verb = actionLower === 'setup' ? 'Completed setup' : actionLower === 'sign-in-link' ? 'Requested sign-in link' : 'Signed in';
    summary = `${verb} (${actor})${after?.via ? ` via ${after.via}` : ''}`;
  } else if (recordType === 'approvals') {
    const verb = VERB_PAST[actionLower] || sentenceCase(action);
    summary = `${verb} approval${label ? ` "${label}"` : ''}`;
  } else if (actionLower === 'attach' || actionLower === 'detach') {
    const file = after?.filename || after?.name || before?.filename || before?.name || label || 'file';
    summary = `${VERB_PAST[actionLower]} "${file}" on ${typeLabel}`;
  } else if (actionLower === 'update') {
    const fieldHint = changes.length
      ? ` (${changes.slice(0, 3).map((c) => c.field).join(', ')}${changes.length > 3 ? ` +${changes.length - 3}` : ''})`
      : '';
    summary = `Updated ${typeLabel}${label ? ` "${label}"` : ''}${fieldHint}`;
  } else if (action.includes('.')) {
    const hint = after?.name || after?.reason || after?.to || after?.summary || label;
    summary = `${sentenceCase(action)}${hint ? ` — ${String(hint).slice(0, 90)}` : ''}`;
  } else if (VERB_PAST[actionLower]) {
    summary = `${VERB_PAST[actionLower]} ${typeLabel}${label ? ` "${label}"` : ''}`;
  } else {
    summary = `${sentenceCase(action)} ${typeLabel}${label ? ` "${label}"` : ''}`;
  }

  const ok = !(
    /fail|error|block|reject|expired/i.test(actionLower)
    || after?.ok === false
    || after?.status === 'failed'
  );

  const descParts = [
    `${actor} performed "${action}" on ${typeLabel}${label ? ` "${label}"` : ''}${recordId ? ` (${recordId})` : ''}.`,
  ];
  if (changes.length) {
    descParts.push(`Changed ${changes.length} ${changes.length === 1 ? 'field' : 'fields'}: ${changes.slice(0, 8).map((c) => c.field).join(', ')}${changes.length > 8 ? ` and ${changes.length - 8} more` : ''}.`);
  }
  if (after?.text || after?.body) {
    const full = String(after.text || after.body).trim();
    descParts.push(`Text: ${full.slice(0, 500)}${full.length > 500 ? '…' : ''}`);
  }
  if (after?.reason) descParts.push(`Reason: ${String(after.reason).slice(0, 300)}`);
  if (after?.error) descParts.push(`Error: ${String(after.error).slice(0, 300)}`);
  if (aiDetect.usesAi && aiDetect.reason) descParts.push(`AI involvement: ${aiDetect.reason}.`);

  const metadata = [
    { label: 'Timestamp', value: formatUkTime(at) },
    { label: 'Actor', value: actor },
    { label: 'Source', value: 'Audit log' },
    { label: 'Category', value: HISTORY_CATEGORIES[category]?.label || category },
    { label: 'Action', value: action },
    { label: 'Record type', value: recordType },
    ...(recordId ? [{ label: 'Record ID', value: recordId }] : []),
    { label: 'AI involved', value: aiDetect.usesAi ? (aiDetect.reason || 'Yes') : 'No' },
  ];

  const payload = {};
  if (row.before !== null && row.before !== undefined) payload.before = sanitizeValue(row.before);
  if (row.after !== null && row.after !== undefined) payload.after = sanitizeValue(row.after);

  return {
    id: `audit:${row.id}`,
    source: 'audit_log',
    at,
    category,
    categoryLabel: HISTORY_CATEGORIES[category]?.label || category,
    actor,
    action,
    recordType,
    recordId: recordId || null,
    recordHref: resolveRecordHref(recordType, recordId, after),
    usesAi: aiDetect.usesAi,
    ok,
    summary,
    ai: null,
    verbose: {
      description: descParts.join(' '),
      changes,
      metadata,
      payload: Object.keys(payload).length ? payload : null,
    },
  };
}

function formatAiEvent(row) {
  const at = row.at instanceof Date ? row.at.toISOString() : String(row.at || '');
  const actor = String(row.actor || 'system');
  const job = String(row.job || 'other');
  const jobLabel = AI_JOB_LABELS[job] || sentenceCase(job);
  const provider = row.provider ? String(row.provider) : null;
  const model = row.model ? String(row.model) : null;
  const promptTokens = Number(row.prompt_tokens) || 0;
  const completionTokens = Number(row.completion_tokens) || 0;
  const totalTokens = promptTokens + completionTokens;
  const costGbp = Number(row.cost_gbp) || 0;
  const ok = row.ok !== false;
  const note = row.note ? String(row.note) : null;
  const targetModel = model || provider || 'model';

  let summary;
  if (ok) {
    const metrics = totalTokens
      ? ` (${totalTokens.toLocaleString('en-GB')} tokens${costGbp > 0 ? ` · £${costGbp.toFixed(4)}` : ''})`
      : '';
    summary = `AI: ${jobLabel} via ${targetModel}${metrics}`;
  } else {
    summary = `AI failed: ${jobLabel} via ${targetModel}${note ? ` — ${note.slice(0, 120)}` : ''}`;
  }

  const descParts = [
    `${actor} ran AI job "${jobLabel}" using ${model || 'unknown model'}${provider ? ` (${provider})` : ''}.`,
    `Tokens used: ${totalTokens.toLocaleString('en-GB')} (${promptTokens.toLocaleString('en-GB')} prompt + ${completionTokens.toLocaleString('en-GB')} completion), estimated cost £${costGbp.toFixed(4)}.`,
    ok ? 'Status: Succeeded.' : 'Status: Failed.',
  ];
  if (note) descParts.push(`Note: ${note.slice(0, 500)}`);

  const metadata = [
    { label: 'Timestamp', value: formatUkTime(at) },
    { label: 'Actor', value: actor },
    { label: 'Source', value: 'AI usage' },
    { label: 'Job', value: `${jobLabel} (${job})` },
    ...(provider ? [{ label: 'Provider', value: provider }] : []),
    ...(model ? [{ label: 'Model', value: model }] : []),
    { label: 'Prompt tokens', value: promptTokens.toLocaleString('en-GB') },
    { label: 'Completion tokens', value: completionTokens.toLocaleString('en-GB') },
    { label: 'Total tokens', value: totalTokens.toLocaleString('en-GB') },
    { label: 'Cost (£)', value: `£${costGbp.toFixed(4)}` },
    { label: 'Status', value: ok ? 'Succeeded' : 'Failed' },
    ...(note ? [{ label: 'Note', value: note.slice(0, 300) }] : []),
  ];

  return {
    id: `ai:${row.id}`,
    source: 'ai_usage',
    at,
    category: 'ai',
    categoryLabel: HISTORY_CATEGORIES.ai.label,
    actor,
    action: job,
    recordType: 'ai_usage',
    recordId: String(row.id),
    recordHref: '#/settings/assistant',
    usesAi: true,
    ok,
    summary,
    ai: {
      job,
      jobLabel,
      provider,
      model,
      promptTokens,
      completionTokens,
      totalTokens,
      costGbp,
      ok,
      note,
    },
    verbose: {
      description: descParts.join(' '),
      changes: [],
      metadata,
      payload: sanitizeValue({
        id: row.id,
        at,
        job,
        provider,
        model,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        cost_gbp: costGbp,
        actor,
        ok,
        note,
      }),
    },
  };
}

/**
 * Calls, recipe runs and logged notes for one contact. These have their own tables, so they are read
 * the same way as the Activity box on the contact's page.
 */
async function contactHistory(db, id, { beforeDate, sinceDate }) {
  const rows = await recordActivity(db, { type: 'contact', id, limit: 100 });
  const events = [];
  rows.forEach((row) => {
    const at = new Date(row.at).toISOString();
    if ((beforeDate && at >= beforeDate) || (sinceDate && at < sinceDate)) return;
    const status = row.status ? sentenceCase(row.status) : '';
    let event;
    if (row.kind === 'call') {
      event = { key: `call:${row.id}`, category: 'comms', recordType: 'calls', recordId: row.id, href: `#/calls/${encodeURIComponent(row.id)}`, summary: `${row.direction === 'inbound' ? 'Incoming call' : 'Outgoing call'}${status ? `: ${status.toLowerCase()}` : ''}`, text: row.summary };
    } else if (row.kind === 'run') {
      event = { key: `run:${row.run_id}`, category: 'automation', recordType: 'recipe_run', recordId: row.run_id, href: `#/recipes/runs/${encodeURIComponent(row.run_id)}`, summary: `${row.one_shot ? 'One shot' : 'Recipe'} ${row.name || ''}${status ? `: ${status.toLowerCase()}` : ''}` };
    } else if (row.kind === 'recipe note' || row.kind.startsWith('Logged ')) {
      event = { key: `note:${at}:${row.kind}:${(row.text || '').slice(0, 40)}`, category: 'records', recordType: 'contacts', recordId: id, href: `#/contact/${encodeURIComponent(id)}`, summary: `${row.kind === 'recipe note' ? 'Recipe note' : row.kind}${row.text ? `: ${row.text.slice(0, 140)}` : ''}`, text: row.text };
    } else return; // everything else is in the audit log already
    events.push({
      id: event.key,
      source: 'activity',
      at,
      category: event.category,
      categoryLabel: HISTORY_CATEGORIES[event.category].label,
      actor: String(row.actor || 'system'),
      action: row.kind,
      recordType: event.recordType,
      recordId: event.recordId,
      recordHref: event.href,
      usesAi: false,
      ok: !/fail|error/i.test(row.status || ''),
      summary: event.summary,
      ai: null,
      verbose: { description: event.text || event.summary, changes: [], metadata: [], payload: null },
    });
  });
  return events;
}

export async function listHistory(
  db,
  {
    limit = 100,
    before = null,
    category = 'all',
    ai = 'all',
    status = 'all',
    days = null,
    q = '',
    contact = null,
  } = {},
) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
  const fetchCap = Math.min(Math.max(safeLimit * 4, 250), 1000);
  const catFilter = category && category !== 'all' ? String(category).toLowerCase() : 'all';
  const aiFilter = ['all', 'ai_only', 'ai_calls', 'non_ai'].includes(ai) ? ai : 'all';
  const statusFilter = status === 'failed' ? 'failed' : 'all';
  const search = String(q || '').trim().toLowerCase();

  let beforeDate = null;
  if (before) {
    const parsed = Date.parse(String(before));
    if (Number.isFinite(parsed)) beforeDate = new Date(parsed).toISOString();
  }
  let sinceDate = null;
  const daysNum = parseInt(days, 10);
  if (Number.isFinite(daysNum) && daysNum > 0 && daysNum <= 3650) {
    sinceDate = new Date(Date.now() - daysNum * 86400 * 1000).toISOString();
  }

  const needAudit = aiFilter !== 'ai_calls' && catFilter !== 'ai';
  // One contact's history (F-403): changes to them, and to anything that names them as its contact.
  const contactId = contact ? String(contact).slice(0, 100) : null;
  const needAi = !contactId && aiFilter !== 'non_ai' && (catFilter === 'all' || catFilter === 'ai');

  const timeWhere = [];
  const timeParams = [];
  if (beforeDate) timeWhere.push(`at < $${timeParams.push(beforeDate)}`);
  if (sinceDate) timeWhere.push(`at >= $${timeParams.push(sinceDate)}`);
  const auditWhere = [...timeWhere];
  const auditParams = [...timeParams];
  if (contactId) {
    const n = auditParams.push(contactId);
    auditWhere.push(`((record_type IN ('contact', 'contacts') AND record_id = $${n}) OR (record_type NOT IN ('contact_activities', 'contact-activities') AND (after->>'contact_id' = $${n} OR before->>'contact_id' = $${n})))`);
  }
  const auditSql = auditWhere.length ? `WHERE ${auditWhere.join(' AND ')}` : '';
  const whereSql = timeWhere.length ? `WHERE ${timeWhere.join(' AND ')}` : '';

  const [auditRes, aiRes, contactEvents] = await Promise.all([
    needAudit
      ? db.query(`SELECT id, at, actor, action, record_type, record_id, before, after FROM audit_log ${auditSql} ORDER BY id DESC LIMIT ${fetchCap}`, auditParams)
      : { rows: [] },
    needAi
      ? db.query(`SELECT id, at, job, provider, model, prompt_tokens, completion_tokens, cost_gbp, actor, ok, note FROM ai_usage ${whereSql} ORDER BY at DESC LIMIT ${fetchCap}`, timeParams)
      : { rows: [] },
    contactId && needAudit ? contactHistory(db, contactId, { beforeDate, sinceDate }) : [],
  ]);

  const auditRows = auditRes.rows || [];
  const aiRows = aiRes.rows || [];

  const merged = [
    ...auditRows.map(formatAuditEvent),
    ...aiRows.map(formatAiEvent),
    ...contactEvents,
  ].sort((a, b) => {
    const diff = Date.parse(b.at) - Date.parse(a.at);
    if (diff !== 0) return diff;
    return String(b.id).localeCompare(String(a.id));
  });

  const filtered = merged.filter((item) => {
    if (catFilter !== 'all' && item.category !== catFilter) return false;
    if (aiFilter === 'ai_only' && !item.usesAi) return false;
    if (aiFilter === 'ai_calls' && item.source !== 'ai_usage') return false;
    if (aiFilter === 'non_ai' && item.usesAi) return false;
    if (statusFilter === 'failed' && item.ok) return false;
    if (search) {
      const haystack = [
        item.summary,
        item.actor,
        item.action,
        item.recordType,
        item.recordId || '',
        item.ai?.model || '',
        item.ai?.job || '',
        item.ai?.jobLabel || '',
        item.verbose?.description || '',
      ].join(' ').toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });

  const byCategory = {};
  let aiCount = 0;
  let aiCallCount = 0;
  let aiTokens = 0;
  let aiCostGbp = 0;
  let errorCount = 0;

  for (const item of filtered) {
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
    if (item.usesAi) aiCount += 1;
    if (item.source === 'ai_usage') {
      aiCallCount += 1;
      aiTokens += item.ai?.totalTokens || 0;
      aiCostGbp += item.ai?.costGbp || 0;
    }
    if (!item.ok) errorCount += 1;
  }

  const items = filtered.slice(0, safeLimit);
  const hasMore = filtered.length > safeLimit
    || (needAudit && auditRows.length === fetchCap)
    || (needAi && aiRows.length === fetchCap);
  const nextBefore = items.length ? items[items.length - 1].at : null;

  return {
    items,
    hasMore,
    nextBefore,
    stats: {
      matched: filtered.length,
      aiCount,
      aiCallCount,
      aiTokens,
      aiCostGbp: Number(aiCostGbp.toFixed(4)),
      errorCount,
      byCategory,
    },
    categories: Object.values(HISTORY_CATEGORIES),
  };
}
