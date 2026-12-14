// Validates `custom` values against the user's field definitions (Settings > Fields).
import { badRequest } from './errors.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function optionValues(def) {
  return (def.options || []).map((o) => (typeof o === 'string' ? o : o.value));
}

function checkOne(def, value) {
  if (value === null || value === undefined || value === '') return null;
  switch (def.type) {
    case 'text':
      return typeof value === 'string' ? null : 'must be text';
    case 'number':
    case 'currency':
      return typeof value === 'number' && Number.isFinite(value) ? null : 'must be a number';
    case 'date':
      return typeof value === 'string' && DATE.test(value) ? null : 'must be a date (YYYY-MM-DD)';
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'select':
      return optionValues(def).includes(value) ? null : `must be one of: ${optionValues(def).join(', ')}`;
    case 'multiselect':
      return Array.isArray(value) && value.every((v) => optionValues(def).includes(v))
        ? null
        : `must be a list from: ${optionValues(def).join(', ')}`;
    case 'url':
      try {
        new URL(value);
        return null;
      } catch {
        return 'must be a URL';
      }
    case 'email':
      return typeof value === 'string' && EMAIL.test(value) ? null : 'must be an email address';
    default:
      return null;
  }
}

/**
 * @param {object} custom  values to check
 * @param {Array} defs     field_definitions rows for this record type (archived ones ignored)
 * @param {{creating: boolean}} opts  required fields are only enforced on create
 */
export function validateCustom(custom = {}, defs = [], { creating = false } = {}) {
  if (typeof custom !== 'object' || Array.isArray(custom) || custom === null) {
    throw badRequest('custom must be an object');
  }
  const active = new Map(defs.filter((d) => !d.archived).map((d) => [d.key, d]));
  const errors = {};
  for (const [key, value] of Object.entries(custom)) {
    const def = active.get(key);
    if (!def) {
      errors[key] = 'unknown field: add it in Settings > Fields first';
      continue;
    }
    const err = checkOne(def, value);
    if (err) errors[key] = err;
  }
  if (creating) {
    for (const def of active.values()) {
      const v = custom[def.key];
      if (def.required && (v === undefined || v === null || v === '')) errors[def.key] = 'is required';
    }
  }
  if (Object.keys(errors).length) throw badRequest('Invalid custom fields', errors);
  return custom;
}
