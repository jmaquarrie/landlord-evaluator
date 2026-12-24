// What one field of a contact used to say, when it changed and who changed it (F-461), read from the history
// every write already leaves in audit_log. Restoring is an ordinary edit, so it is checked and recorded like one.
import { badRequest, notFound } from './errors.js';
import { getRecord, updateRecord } from './records.js';

// A field on the page, and the columns behind it. Private or internal columns are left out on purpose.
const FIELDS = {
  name: ['name'], kind: ['kind'], company: ['company', 'company_id'], email: ['email'], phone: ['phone'],
  preferred_channel: ['preferred_channel'], do_not_call: ['do_not_call'], trades: ['trades'], tags: ['tags'],
  follow_up: ['next_follow_up_on', 'follow_up_days'],
};
const CUSTOM = /^custom\.([\w-]{1,80})$/;

function reader(field) {
  const key = CUSTOM.exec(field)?.[1];
  if (key) return (row) => (row && 'custom' in row ? { value: row.custom?.[key] ?? null } : null);
  if (!Object.hasOwn(FIELDS, field)) throw badRequest('That field has no history.');
  // Some writes only note the column they changed, so a missing one means "not said", never "empty".
  return (row) => {
    const had = FIELDS[field].filter((c) => row && c in row);
    return had.length ? Object.fromEntries(had.map((c) => [c, row[c] ?? null])) : null;
  };
}

const blank = (v) => (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) ? null : v);
const same = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => JSON.stringify(blank(a[k])) === JSON.stringify(blank(b[k])));

/**
 * Every value the field has held, newest first: { id, values, at, by, current }. `at` is when it was set, or null
 * for the value it already had when the history starts, or one that changed without being recorded.
 */
export async function contactFieldHistory(db, contactId, field, { access }) {
  const read = reader(field);
  const contact = await getRecord(db, 'contacts', contactId, { access });
  const { rows } = await db.query(
    "SELECT id, at, actor, before, after FROM audit_log WHERE record_type = 'contacts' AND record_id = $1 AND after IS NOT NULL ORDER BY id", [contactId]);
  const held = [];
  const add = (values, id, at, by) => {
    if (!values) return;
    const last = held.at(-1)?.values;
    const full = { ...last, ...values };
    if (!last || !same(last, full)) held.push({ id, values: full, at, by });
  };
  for (const r of rows) {
    add(read(r.before), `${r.id}:before`, null, null);
    add(read(r.after), `${r.id}:after`, r.at, r.actor);
  }
  add(read(contact), 'now', null, null);

  if (field === 'company') {
    const ids = [...new Set(held.map((h) => h.values.company_id).filter(Boolean))];
    const names = new Map((ids.length ? (await db.query('SELECT id, name FROM companies WHERE id = ANY($1)', [ids])).rows : []).map((c) => [c.id, c.name]));
    for (const h of held) h.company = names.get(h.values.company_id) || h.values.company || null;
  }
  return held.reverse().map((h, i) => ({ ...h, current: i === 0 }));
}

/** Puts back a value from the list above. Returns the contact. */
export async function restoreContactField(db, contactId, { field, entry }, { access }) {
  const found = (await contactFieldHistory(db, contactId, String(field || ''), { access })).find((h) => h.id === entry);
  if (!found) throw notFound('That entry is no longer in the history.');
  if (found.current) throw badRequest('That is already the current value.');
  const key = CUSTOM.exec(field)?.[1];
  const patch = key ? { custom: { [key]: found.values.value } } : { ...found.values };
  // These columns hold a list or a yes or no, never nothing.
  for (const c of ['trades', 'tags']) if (c in patch) patch[c] ??= [];
  if ('do_not_call' in patch) patch.do_not_call ??= false;
  return updateRecord(db, 'contacts', contactId, patch, { access });
}
