// HubSpot-style event enrolment criteria, exclusions, and stage progression helpers.
// Shared between the server event engine, preview API, and the recipe builder UI.
import { STAGES, dealStages } from './defaults.js';

export const ENROL_RECORD_TYPES = [
  { key: 'contact', label: 'Contact', path: 'contacts' },
  { key: 'company', label: 'Company', path: 'companies' },
  { key: 'deal', label: 'Deal', path: 'deals' },
  { key: 'property', label: 'Property', path: 'properties' },
  { key: 'project', label: 'Project', path: 'projects' },
  { key: 'task', label: 'Task', path: 'tasks' },
  { key: 'tenancy', label: 'Tenancy', path: 'tenancies' },
  { key: 'viewing', label: 'Viewing', path: 'viewings' },
  { key: 'compliance', label: 'Compliance item', path: 'compliance' },
];

export const ENROL_RECORD_BY_KEY = Object.fromEntries(ENROL_RECORD_TYPES.map((t) => [t.key, t]));
export const ENROL_RECORD_BY_PATH = Object.fromEntries(ENROL_RECORD_TYPES.map((t) => [t.path, t]));

export const ENROL_OPERATORS = [
  { key: 'eq', label: 'equals', needsValue: true },
  { key: 'neq', label: 'does not equal', needsValue: true },
  { key: 'contains', label: 'contains', needsValue: true },
  { key: 'not_contains', label: 'does not contain', needsValue: true },
  { key: 'starts_with', label: 'starts with', needsValue: true },
  { key: 'in', label: 'is any of', needsValue: true },
  { key: 'not_in', label: 'is none of', needsValue: true },
  { key: 'gt', label: 'is greater than', needsValue: true },
  { key: 'gte', label: 'is at least', needsValue: true },
  { key: 'lt', label: 'is less than', needsValue: true },
  { key: 'lte', label: 'is at most', needsValue: true },
  { key: 'is_known', label: 'is known', needsValue: false },
  { key: 'is_unknown', label: 'is empty', needsValue: false },
  { key: 'changed', label: 'has changed', needsValue: false, changeOnly: true },
  { key: 'changed_to', label: 'changed to', needsValue: true, changeOnly: true },
  { key: 'changed_from', label: 'changed from', needsValue: true, changeOnly: true },
  { key: 'progressed', label: 'progressed forward', needsValue: false, changeOnly: true, orderedOnly: true },
];

export const ENROL_OPERATOR_SET = new Set(ENROL_OPERATORS.map((o) => o.key));
export const enrolOperator = (key) => ENROL_OPERATORS.find((o) => o.key === key);

export const ENROL_FIELDS = {
  contact: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'kind', label: 'Kind', type: 'text' },
    { key: 'company', label: 'Company', type: 'text' },
    { key: 'email', label: 'Email', type: 'text' },
    { key: 'phone', label: 'Phone', type: 'text' },
    { key: 'tags', label: 'Tags', type: 'array' },
    { key: 'trades', label: 'Trades', type: 'array' },
    { key: 'preferred_channel', label: 'Preferred channel', type: 'select', options: ['email', 'sms', 'call'] },
    { key: 'core_team', label: 'Core team', type: 'boolean' },
    { key: 'do_not_call', label: 'Do not call', type: 'boolean' },
    { key: 'follow_up_days', label: 'Follow-up days', type: 'number' },
    { key: 'next_follow_up_on', label: 'Next follow-up date', type: 'date' },
    { key: 'notes', label: 'Notes', type: 'text' },
  ],
  company: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'kind', label: 'Kind', type: 'text' },
    { key: 'website', label: 'Website', type: 'text' },
    { key: 'email', label: 'Email', type: 'text' },
    { key: 'phone', label: 'Phone', type: 'text' },
    { key: 'address', label: 'Address', type: 'text' },
    { key: 'tags', label: 'Tags', type: 'array' },
    { key: 'notes', label: 'Notes', type: 'text' },
  ],
  deal: [
    { key: 'stage', label: 'Stage', type: 'select', ordered: true, options: STAGES },
    { key: 'entity_id', label: 'Entity ID', type: 'text' },
    { key: 'property_id', label: 'Property ID', type: 'text' },
    { key: 'data.address', label: 'Address', type: 'text' },
    { key: 'data.postcode', label: 'Postcode', type: 'text' },
    { key: 'data.strategy', label: 'Strategy', type: 'text' },
  ],
  property: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'address', label: 'Address', type: 'text' },
    { key: 'postcode', label: 'Postcode', type: 'text' },
    { key: 'nation', label: 'Nation', type: 'text' },
    { key: 'tenure', label: 'Tenure', type: 'text' },
    { key: 'strategy', label: 'Strategy', type: 'text' },
    { key: 'beds', label: 'Bedrooms', type: 'number' },
    { key: 'bathrooms', label: 'Bathrooms', type: 'number' },
    { key: 'property_type', label: 'Property type', type: 'text' },
    { key: 'furnishing', label: 'Furnishing', type: 'text' },
    { key: 'council_tax_band', label: 'Council tax band', type: 'text' },
  ],
  project: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'stage', label: 'Stage', type: 'text' },
    { key: 'entity_id', label: 'Entity ID', type: 'text' },
    { key: 'property_id', label: 'Property ID', type: 'text' },
    { key: 'deal_id', label: 'Deal ID', type: 'text' },
  ],
  task: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'stage', label: 'Stage', type: 'text' },
    { key: 'work_state', label: 'Status', type: 'select', options: ['todo', 'active', 'waiting'] },
    { key: 'priority', label: 'Priority', type: 'select', options: ['urgent', 'high', 'normal', 'low'] },
    { key: 'due_on', label: 'Due date', type: 'date' },
    { key: 'done_at', label: 'Completed at', type: 'date' },
    { key: 'tags', label: 'Tags', type: 'array' },
    { key: 'description', label: 'Description', type: 'text' },
  ],
  tenancy: [
    { key: 'status', label: 'Status', type: 'select', options: ['upcoming', 'current', 'periodic', 'ended'] },
    { key: 'start_on', label: 'Start date', type: 'date' },
    { key: 'fixed_term_end', label: 'Fixed term end', type: 'date' },
    { key: 'ended_on', label: 'End date', type: 'date' },
    { key: 'rent', label: 'Rent (£)', type: 'number' },
    { key: 'rent_due_day', label: 'Rent due day', type: 'number' },
    { key: 'deposit_scheme', label: 'Deposit scheme', type: 'text' },
    { key: 'notes', label: 'Notes', type: 'text' },
  ],
  viewing: [
    { key: 'title', label: 'Title', type: 'text' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'event_type', label: 'Event type', type: 'text' },
    { key: 'address', label: 'Address', type: 'text' },
    { key: 'postcode', label: 'Postcode', type: 'text' },
    { key: 'scheduled_for', label: 'Scheduled for', type: 'date' },
    { key: 'notes', label: 'Notes', type: 'text' },
  ],
  compliance: [
    { key: 'rule_key', label: 'Rule key', type: 'text' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'last_done', label: 'Last done', type: 'date' },
    { key: 'next_due', label: 'Next due', type: 'date' },
    { key: 'notes', label: 'Notes', type: 'text' },
  ],
};

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function getFieldValue(obj, path) {
  if (!obj || typeof obj !== 'object' || !path) return undefined;
  const parts = String(path).split('.');
  let cur = obj;
  for (const part of parts) {
    if (!part || FORBIDDEN_KEYS.has(part) || cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

const isBlank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

function normText(v) {
  if (v === undefined || v === null) return '';
  return String(v).trim().toLowerCase();
}

function normList(v) {
  if (Array.isArray(v)) return v.map(normText).filter(Boolean);
  return String(v ?? '').split(',').map(normText).filter(Boolean);
}

function sameValue(a, b) {
  if (isBlank(a) && isBlank(b)) return true;
  if (typeof a === 'boolean' || b === 'true' || b === 'false' || typeof b === 'boolean') {
    const ba = a === true || normText(a) === 'true';
    const bb = b === true || normText(b) === 'true';
    if (['true', 'false'].includes(normText(a)) && ['true', 'false'].includes(normText(b))) return ba === bb;
  }
  if (Array.isArray(a)) return a.some((item) => normText(item) === normText(b));
  return normText(a) === normText(b);
}

/** True when a deal/stage moved strictly forward along the configured pipeline (excluding Dropped). */
export function isStageProgression(beforeStage, afterStage, stages = null) {
  const ordered = Array.isArray(stages) && stages.length ? stages : dealStages();
  const b = normText(beforeStage);
  const a = normText(afterStage);
  if (!a || b === a || a === 'dropped') return false;
  const idx = (s) => ordered.findIndex((item) => normText(item) === s);
  const bi = idx(b);
  const ai = idx(a);
  if (ai === -1) return false;
  if (bi === -1) return true;
  return ai > bi;
}

/** Compare numbers when both parse cleanly, otherwise ISO dates / strings. */
function compareValues(a, b) {
  if (isBlank(a) || isBlank(b)) return null;
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '') {
    return na === nb ? 0 : na > nb ? 1 : -1;
  }
  const sa = String(a).trim();
  const sb = String(b).trim();
  if (sa === sb) return 0;
  return sa > sb ? 1 : -1;
}

export function matchesCondition(cond, { record = {}, before = null, stages = null } = {}) {
  if (!cond || typeof cond !== 'object' || !cond.field) return true;
  const op = String(cond.op || 'eq');
  const val = getFieldValue(record, cond.field);
  const prev = before ? getFieldValue(before, cond.field) : undefined;
  const target = cond.value;

  switch (op) {
    case 'eq':
      return sameValue(val, target);
    case 'neq':
      return !sameValue(val, target);
    case 'contains': {
      const needle = normText(target);
      if (!needle) return true;
      if (Array.isArray(val)) return val.some((item) => normText(item).includes(needle));
      return normText(val).includes(needle);
    }
    case 'not_contains': {
      const needle = normText(target);
      if (!needle) return true;
      if (Array.isArray(val)) return !val.some((item) => normText(item).includes(needle));
      return !normText(val).includes(needle);
    }
    case 'starts_with':
      return normText(val).startsWith(normText(target));
    case 'in': {
      const list = normList(target);
      if (!list.length) return false;
      if (Array.isArray(val)) return val.some((item) => list.includes(normText(item)));
      return list.includes(normText(val));
    }
    case 'not_in': {
      const list = normList(target);
      if (!list.length) return true;
      if (Array.isArray(val)) return !val.some((item) => list.includes(normText(item)));
      return !list.includes(normText(val));
    }
    case 'gt': {
      const cmp = compareValues(val, target);
      return cmp !== null && cmp > 0;
    }
    case 'gte': {
      const cmp = compareValues(val, target);
      return cmp !== null && cmp >= 0;
    }
    case 'lt': {
      const cmp = compareValues(val, target);
      return cmp !== null && cmp < 0;
    }
    case 'lte': {
      const cmp = compareValues(val, target);
      return cmp !== null && cmp <= 0;
    }
    case 'is_known':
      return !isBlank(val);
    case 'is_unknown':
      return isBlank(val);
    case 'changed':
      return before != null && !sameValue(prev, val);
    case 'changed_to':
      return before != null && !sameValue(prev, val) && sameValue(val, target);
    case 'changed_from':
      return before != null && !sameValue(prev, val) && sameValue(prev, target);
    case 'progressed':
      return before != null && isStageProgression(prev, val, stages);
    default:
      return false;
  }
}

function cleanRules(list) {
  return Array.isArray(list) ? list.filter((c) => c && typeof c === 'object' && String(c.field || '').trim()) : [];
}

/**
 * Evaluate HubSpot-style inclusion + exclusion enrolment criteria against a record (and optional previous snapshot).
 * Returns `{ matched: boolean, excluded: boolean, reason: string }`.
 */
export function evaluateEnrolment(enrolment, { record = {}, before = null, stages = null } = {}) {
  if (!enrolment || typeof enrolment !== 'object') {
    return { matched: true, excluded: false, reason: 'No extra filters' };
  }
  const includes = cleanRules(enrolment.conditions);
  const excludes = cleanRules(enrolment.exclusions);
  const incMatch = enrolment.match === 'any' ? 'any' : 'all';
  const excMatch = enrolment.exclusionMatch === 'all' ? 'all' : 'any';

  if (includes.length) {
    const ok = incMatch === 'any'
      ? includes.some((c) => matchesCondition(c, { record, before, stages }))
      : includes.every((c) => matchesCondition(c, { record, before, stages }));
    if (!ok) {
      return { matched: false, excluded: false, reason: 'Did not match enrolment criteria' };
    }
  }

  if (excludes.length) {
    const hit = excMatch === 'all'
      ? excludes.every((c) => matchesCondition(c, { record, before, stages }))
      : excludes.some((c) => matchesCondition(c, { record, before, stages }));
    if (hit) {
      return { matched: false, excluded: true, reason: 'Excluded by enrolment rule' };
    }
  }

  return { matched: true, excluded: false, reason: includes.length ? 'Matched criteria' : 'Eligible' };
}

export function validateEnrolment(enrolment) {
  if (enrolment == null) return [];
  if (typeof enrolment !== 'object' || Array.isArray(enrolment)) {
    return ['Enrolment rules must be an object.'];
  }
  const issues = [];
  for (const [label, list] of [['condition', enrolment.conditions], ['exclusion', enrolment.exclusions]]) {
    if (list == null) continue;
    if (!Array.isArray(list)) {
      issues.push(`Enrolment ${label}s must be a list.`);
      continue;
    }
    for (const c of list) {
      if (!c || typeof c !== 'object') {
        issues.push(`Each ${label} must be an object.`);
        continue;
      }
      if (!String(c.field || '').trim()) {
        issues.push(`Each ${label} needs a property.`);
      }
      if (!ENROL_OPERATOR_SET.has(String(c.op || 'eq'))) {
        issues.push(`Unknown ${label} operator "${c.op}".`);
      }
    }
  }
  return issues;
}

export function describeCondition(cond) {
  const op = enrolOperator(cond?.op || 'eq');
  const field = String(cond?.field || '').replace(/^data\./, '').replaceAll('_', ' ');
  if (!op) return field;
  if (!op.needsValue) return `${field} ${op.label}`;
  return `${field} ${op.label} “${cond?.value ?? ''}”`;
}

export function summariseEnrolment(enrolment) {
  if (!enrolment || typeof enrolment !== 'object') return '';
  const includes = cleanRules(enrolment.conditions);
  const excludes = cleanRules(enrolment.exclusions);
  const parts = [];
  if (includes.length) {
    const joiner = enrolment.match === 'any' ? ' OR ' : ' AND ';
    parts.push(`if ${includes.slice(0, 2).map(describeCondition).join(joiner)}${includes.length > 2 ? ` (+${includes.length - 2})` : ''}`);
  }
  if (excludes.length) {
    parts.push(`excluding ${excludes.length} rule${excludes.length === 1 ? '' : 's'}`);
  }
  return parts.join(' · ');
}
