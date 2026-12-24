// The tags a recipe step can use for the record it runs on, named after that record:
// {{contact.name}}, {{company.phone}}, {{deal.agentEmail}}. {{item.…}} is only for "one of several".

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

/** The fields a step can use for one kind of record. */
export const recordTagFields = (recordType) => FIELDS[String(recordType || '').replaceAll('-', '_')] || [];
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
