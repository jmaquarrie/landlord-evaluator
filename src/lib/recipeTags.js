// The tags a recipe step can use for the record it runs on, named after that record:
// {{contact.name}}, {{company.phone}}, {{deal.agentEmail}}. {{item.…}} is only for "one of several".
// Also provides the full object + custom property catalog for the filterable variable picker.
import { ENROL_FIELDS } from './recipeEnrolment.js';
import { RECORD_RELATIONS } from './recipeStarts.js';

const FIELDS = {
  contact: ['name', 'email', 'phone', 'company'],
  company: ['name', 'email', 'phone', 'address', 'website'],
  property: ['name', 'address', 'postcode'],
  deal: ['address', 'postcode', 'price', 'beds', 'stage', 'listingUrl', 'agentName', 'agentEmail', 'agentPhone'],
  project: ['name', 'stage'],
  task: ['name', 'description', 'due_on'],
  email: ['subject', 'from_name', 'from_address'],
  call: ['summary', 'from_number', 'to_number'],
};

export const OBJECT_TAG_LABELS = {
  common: 'Common & run',
  steps: 'Previous steps',
  contact: 'Contact',
  company: 'Company',
  property: 'Property',
  deal: 'Deal',
  project: 'Project',
  task: 'Task',
  tenancy: 'Tenancy',
  viewing: 'Viewing',
  compliance: 'Compliance',
  email: 'Email',
  call: 'Call',
};

const humanize = (key) => {
  const s = String(key || '').replace(/^data\./, '').replaceAll('_', ' ');
  return s ? `${s[0].toUpperCase()}${s.slice(1)}` : '';
};

const EXTRA_BUILT_IN = {
  deal: [
    { key: 'address', label: 'Address' },
    { key: 'postcode', label: 'Postcode' },
    { key: 'price', label: 'Price' },
    { key: 'beds', label: 'Bedrooms' },
    { key: 'stage', label: 'Stage' },
    { key: 'listingUrl', label: 'Listing URL' },
    { key: 'agentName', label: 'Agent name' },
    { key: 'agentEmail', label: 'Agent email' },
    { key: 'agentPhone', label: 'Agent phone' },
  ],
  email: [
    { key: 'subject', label: 'Subject' },
    { key: 'from_name', label: 'From name' },
    { key: 'from_address', label: 'From email' },
  ],
  call: [
    { key: 'summary', label: 'Summary' },
    { key: 'from_number', label: 'From number' },
    { key: 'to_number', label: 'To number' },
  ],
};

/** All built-in property definitions for a given object type. */
export function objectPropertyDefs(objectType) {
  const norm = String(objectType || '').replaceAll('-', '_');
  const seen = new Set();
  const out = [];
  const push = (key, label) => {
    const clean = String(key || '').replace(/^data\./, '');
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push({ key: clean, label: label || humanize(clean) });
  };
  for (const f of ENROL_FIELDS[norm] || []) push(f.key, f.label);
  for (const f of EXTRA_BUILT_IN[norm] || []) push(f.key, f.label);
  for (const f of FIELDS[norm] || []) push(f, humanize(f));
  return out;
}

/** Normalise a custom field_definitions record_type (plural or kebab) into tag prefix. */
export function normalizeObjectKey(recordType) {
  if (!recordType) return '';
  const s = String(recordType).trim().toLowerCase().replaceAll('-', '_');
  const map = {
    contacts: 'contact',
    companies: 'company',
    properties: 'property',
    deals: 'deal',
    projects: 'project',
    tasks: 'task',
    tenancies: 'tenancy',
    viewings: 'viewing',
    emails: 'email',
    calls: 'call',
  };
  return map[s] || s;
}

/** The fields a step can use for one kind of record. */
export const recordTagFields = (recordType) => FIELDS[normalizeObjectKey(recordType)] || [];

const PERSON = {
  company: { name: 'name', email: 'email', phone: 'phone' },
  deal: { name: 'agentName', email: 'agentEmail', phone: 'agentPhone' },
  email: { name: 'from_name', email: 'from_address' },
};
const tag = (path) => `{{${path}}}`;
const findsPeople = (steps) => (steps || []).some((s) => s.type === 'research.find' || s.config?.forEach || s.forEach);

/** What the person a step contacts is called: the attached record, or each person found. */
function personPath(field, recordType, steps) {
  if (recordType === 'contact') return findsPeople(steps) ? `item.${field}` : `contact.${field}`;
  if (findsPeople(steps)) return `contact.${field}`;
  const own = PERSON[recordType]?.[field];
  return own ? `${recordType}.${own}` : `contact.${field}`;
}

/** The tags to offer for a step, given the attached record type and the steps up to this one. */
export function recordTags(recordType, steps = []) {
  const type = recordType ? String(recordType).replaceAll('-', '_') : null;
  const paths = type ? (FIELDS[type] || ['name']).map((f) => `${type}.${f}`) : [];
  const people = ['name', 'email', 'phone'].map((f) => personPath(f, type, steps));
  if (!type || findsPeople(steps)) paths.push(...people);
  if (type !== 'property') paths.push('property.address');
  return [...new Set(paths)].map(tag);
}

/** A new step's starting settings, with its recipient set to this recipe's own record. */
export function withRecordTags(config, recordType, steps = []) {
  const type = recordType ? String(recordType).replaceAll('-', '_') : null;
  return Object.fromEntries(Object.entries(config || {}).map(([key, value]) => [
    key,
    typeof value === 'string'
      ? value.replace(/\{\{contact\.(name|email|phone)\}\}/g, (_, field) => tag(personPath(field, type, steps)))
      : value,
  ]));
}

const ALL_OBJECTS = ['contact', 'company', 'property', 'deal', 'project', 'task', 'tenancy', 'viewing', 'compliance', 'email', 'call'];

/**
 * Builds grouped, filterable template variables covering:
 * - common run/input/call tokens
 * - attached object & linked objects (for one-shots or attached recipes)
 * - all object types (for recipes)
 * - custom properties from `field_definitions` (`{{<object>.custom.<key>}}`)
 * - previous step outputs
 */
export function buildTemplateVariableGroups({
  recordType = null,
  customFields = [],
  inputsList = [],
  earlierSteps = [],
  isOneShot = false,
  attachedRecord = null,
} = {}) {
  const primary = normalizeObjectKey(recordType);
  const linked = primary ? Object.keys(RECORD_RELATIONS[primary] || {}) : [];
  const orderedObjects = isOneShot && primary
    ? [...new Set([primary, ...linked, 'property', ...ALL_OBJECTS])]
    : primary
      ? [...new Set([primary, ...linked, ...ALL_OBJECTS])]
      : ALL_OBJECTS;

  const customByObj = new Map();
  for (const def of Array.isArray(customFields) ? customFields : []) {
    if (!def || def.archived || !def.key) continue;
    const objKey = normalizeObjectKey(def.record_type);
    if (!objKey) continue;
    if (!customByObj.has(objKey)) customByObj.set(objKey, []);
    customByObj.get(objKey).push({ key: def.key, label: def.label || humanize(def.key) });
  }

  const groups = [];

  const commonVars = [
    ...(inputsList || []).filter((i) => i?.key).map((i) => ({
      token: `{{inputs.${i.key}}}`,
      label: i.label || i.key,
      object: 'common',
      custom: false,
    })),
    { token: '{{owner.name}}', label: 'Owner name', object: 'common', custom: false },
    { token: '{{now}}', label: 'Current timestamp', object: 'common', custom: false },
    { token: '{{lastCall.summary}}', label: 'Last call summary', object: 'common', custom: false },
    { token: '{{lastCall.actionItems}}', label: 'Last call action items', object: 'common', custom: false },
    { token: '{{lastCall.at}}', label: 'Last call date', object: 'common', custom: false },
  ];
  groups.push({ id: 'common', label: OBJECT_TAG_LABELS.common, items: commonVars });

  if (Array.isArray(earlierSteps) && earlierSteps.length > 0) {
    groups.push({
      id: 'steps',
      label: OBJECT_TAG_LABELS.steps,
      items: earlierSteps.map((s) => ({
        token: `{{steps.${s.id}.output.summary}}`,
        label: `${s.name || s.label || s.id} summary`,
        object: 'steps',
        custom: false,
      })),
    });
  }

  // If this is a one-shot with an attached record, also expose any extra populated custom keys.
  const attachedCustomKeys = attachedRecord?.custom && typeof attachedRecord.custom === 'object'
    ? Object.keys(attachedRecord.custom)
    : [];

  for (const objKey of orderedObjects) {
    const items = [];
    const seen = new Set();
    const push = (token, label, custom = false) => {
      if (seen.has(token)) return;
      seen.add(token);
      items.push({ token, label, object: objKey, custom });
    };
    for (const def of objectPropertyDefs(objKey)) {
      push(`{{${objKey}.${def.key}}}`, def.label, false);
    }
    for (const c of customByObj.get(objKey) || []) {
      push(`{{${objKey}.custom.${c.key}}}`, c.label, true);
    }
    if (objKey === primary) {
      for (const key of attachedCustomKeys) {
        push(`{{${objKey}.custom.${key}}}`, humanize(key), true);
      }
    }
    if (items.length > 0) {
      const label = OBJECT_TAG_LABELS[objKey] || humanize(objKey);
      const badge = objKey === primary ? ' (attached)' : linked.includes(objKey) ? ' (linked)' : '';
      groups.push({ id: objKey, label: `${label}${badge}`, items });
    }
  }

  // Include any custom field record types outside the standard list.
  for (const [objKey, defs] of customByObj.entries()) {
    if (orderedObjects.includes(objKey)) continue;
    groups.push({
      id: objKey,
      label: humanize(objKey),
      items: defs.map((c) => ({ token: `{{${objKey}.custom.${c.key}}}`, label: c.label, object: objKey, custom: true })),
    });
  }

  return groups;
}
