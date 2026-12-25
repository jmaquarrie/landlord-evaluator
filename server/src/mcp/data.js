// What an outside agent can read (edit.js has what it can change). Every field is listed here by name: a new column in the database is
// never shared until someone adds it. Not shared at all: emails, calls, documents, files, passwords,
// settings, custom fields, policy numbers, deposit references, people's income, archived records.
import { scopeCondition } from '../domain/access.js';
import { booksWhere } from '../domain/freeagentMirror.js';
import { badRequest, notFound } from '../domain/errors.js';
import { profitAndLoss, taxYearOf } from '../domain/reports.js';
import { resource } from '../domain/records.js';
import { today } from '../domain/ids.js';

// area: the area a key needs for this type. fields: always shown. Other keys: extra fields for a key that
// also has that area. date: the column from and to apply to. path: its name in resources.js, if different.
export const TYPES = {
  entities: { area: 'portfolio', fields: 'id name kind company_number accounts_due confirmation_due', date: 'accounts_due', where: 'archived_at IS NULL' },
  properties: { area: 'portfolio', fields: 'id entity_id name address postcode nation tenure status strategy beds acquired_on', money: 'purchase_price purchase_costs', date: 'acquired_on' },
  compliance: { area: 'portfolio', fields: 'id property_id rule_key last_done next_due status', notes: 'notes', date: 'next_due' },
  tenancies: { area: 'portfolio', fields: 'id property_id status start_on fixed_term_end ended_on', money: 'rent rent_frequency rent_due_day deposit deposit_scheme', contacts: 'tenants', notes: 'notes', date: 'start_on' },
  insurance: { area: 'portfolio', fields: 'id entity_id property_id insurer renews_on', money: 'premium sum_insured rebuild_cost', notes: 'notes', date: 'renews_on' },
  loans: { area: 'money', fields: 'id entity_id property_id lender product balance rate rate_type revert_rate repayment_type monthly_payment fixed_until term_end', notes: 'notes', date: 'fixed_until' },
  valuations: { area: 'money', fields: 'id property_id valued_on amount source', notes: 'notes', date: 'valued_on' },
  transactions: { path: 'ledger', area: 'money', fields: 'id entity_id property_id project_id date amount category capital_or_revenue', notes: 'description', date: 'date',
    // The books only, as every report does. A connected owner's agent statements repeat what the bank already shows.
    where: booksWhere('ledger_lines') },
  projects: { area: 'work', fields: 'id entity_id property_id name stage', where: 'deleted_at IS NULL' },
  tasks: { area: 'work', fields: 'id project_id parent_id name stage work_state priority due_on done_at', notes: 'description', date: 'due_on', where: 'project_id IN (SELECT id FROM projects WHERE deleted_at IS NULL)' },
  deals: { area: 'deals', fields: 'id entity_id stage', data: 'address postcode askingPrice beds baths', dataNotes: 'notes' },
  contacts: { area: 'contacts', fields: 'id kind name company company_id email phone trades', notes: 'notes', where: 'deleted_at IS NULL' },
  companies: { area: 'contacts', fields: 'id kind name website email phone address', notes: 'notes', where: 'deleted_at IS NULL' },
};
export const MAX_ROWS = 50;
const LINKS = ['entity_id', 'property_id', 'project_id', 'company_id'];
const split = (s) => (s ? s.split(' ') : []);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Read-only access to the key's owners. Never an owner's own access. */
export const accessOfKey = (key) => ({ actor: `agent: ${key.name}`, isOwner: false, read: new Set(key.entity_ids), write: new Set() });

/** The names of the fields this key sees on a kind of record. */
export const fieldsFor = (key, type) => [...shape(key, type).sql.keys()];

export const typesFor = (key) => Object.keys(TYPES).filter((t) => key.areas.includes(TYPES[t].area));

function shape(key, type) {
  if (typeof type !== 'string' || !Object.hasOwn(TYPES, type) || !key.areas.includes(TYPES[type].area)) throw badRequest(`This key can't read that. It can read: ${typesFor(key).join(', ')}.`);
  const t = TYPES[type];
  const has = (a) => key.areas.includes(a);
  const columns = [...split(t.fields), ...['money', 'contacts', 'notes'].filter(has).flatMap((a) => split(t[a]))];
  const data = [...split(t.data), ...(has('notes') ? split(t.dataNotes) : [])];
  return { t, columns, sql: new Map([...columns.map((c) => [c, c]), ...data.map((d) => [d, `data->>'${d}'`])]) };
}

function limits(key, type, t, add) {
  const r = resource(t.path || type);
  const where = t.where ? [t.where] : [];
  if (type === 'deals') where.push(`(entity_id IS NULL OR entity_id = ANY(${add(key.entity_ids)}))`);
  else {
    const scope = scopeCondition(r, accessOfKey(key), add);
    if (scope) where.push(scope);
    // Contacts belong to no one owner. They are the only shared lists an outside agent can be given.
    else if (t.area !== 'contacts') throw notFound('Not available.');
  }
  return { table: r.table, where };
}

const tidy = (row) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null).map(([k, v]) => [k, typeof v === 'string' && v.length > 2000 ? `${v.slice(0, 2000)}…` : v]));

export function describeTypes(key) {
  return Object.fromEntries(typesFor(key).map((type) => {
    const { t, sql } = shape(key, type);
    return [type, { fields: [...sql.keys()], ...(t.date ? { from_to_apply_to: t.date } : {}) }];
  }));
}

export async function listRecords(db, key, { type, query, entity_id, property_id, project_id, company_id, status, from, to, limit = 25, offset = 0 }) {
  const { t, columns, sql } = shape(key, type);
  const params = [];
  const add = (v) => `$${params.push(v)}`;
  const { table, where } = limits(key, type, t, add);
  for (const [k, v] of Object.entries({ entity_id, property_id, project_id, company_id })) {
    if (v === undefined) continue;
    if (!LINKS.includes(k) || !columns.includes(k)) throw badRequest(`${type} can't be filtered by ${k}.`);
    where.push(`${k} = ${add(v)}`);
  }
  if (status !== undefined) {
    const col = ['status', 'stage'].find((c) => columns.includes(c));
    if (!col) throw badRequest(`${type} have no status.`);
    where.push(`lower(${col}) = lower(${add(status)})`);
  }
  for (const [v, op] of [[from, '>='], [to, '<=']]) {
    if (v === undefined) continue;
    if (!t.date) throw badRequest(`${type} have no date to filter by.`);
    if (!DAY.test(v) || Number.isNaN(Date.parse(v))) throw badRequest('Dates are YYYY-MM-DD.');
    where.push(`${t.date} ${op} ${add(v)}`);
  }
  if (query?.trim()) {
    const p = add(query.trim());
    where.push(`(${[...sql.values()].map((c) => `strpos(lower((${c})::text), lower(${p})) > 0`).join(' OR ')})`);
  }
  const n = Math.min(Math.max(Math.trunc(limit), 1), MAX_ROWS);
  const { rows } = await db.query(`SELECT ${[...sql].map(([name, c]) => `${c} AS "${name}"`).join(', ')} FROM ${table}
    WHERE ${where.join(' AND ') || 'true'} ORDER BY ${t.date ? `${t.date} DESC NULLS LAST, ` : ''}id LIMIT ${n + 1} OFFSET ${add(Math.max(0, Math.trunc(offset)))}`, params);
  return { type, records: rows.slice(0, n).map(tidy), ...(rows.length > n ? { next_offset: offset + n } : {}) };
}

export async function getRecord(db, key, { type, id }) {
  const { t, sql } = shape(key, type);
  const params = [];
  const add = (v) => `$${params.push(v)}`;
  const { table, where } = limits(key, type, t, add);
  const { rows } = await db.query(`SELECT ${[...sql].map(([name, c]) => `${c} AS "${name}"`).join(', ')} FROM ${table} WHERE ${[...where, `id = ${add(id)}`].join(' AND ')}`, params);
  // The same answer whether it doesn't exist or belongs to someone else.
  if (!rows[0]) throw notFound('No record with that ID.');
  return { type, record: tidy(rows[0]) };
}

const totals = ({ income, expenses, financeCosts, capital, profit }) => ({ income, expenses, finance_costs: financeCosts, capital, profit });

export async function profit(db, key, { tax_year, from, to }) {
  if (!key.areas.includes('money')) throw badRequest("This key can't read money.");
  if ((from === undefined) !== (to === undefined)) throw badRequest('Give both from and to, or a tax_year.');
  if (from !== undefined && (!DAY.test(from) || !DAY.test(to) || from > to || Date.parse(to) - Date.parse(from) > 3 * 366 * 864e5)) throw badRequest('Dates are YYYY-MM-DD, up to three years apart.');
  const year = from === undefined ? taxYearOf(`${tax_year ?? taxYearOf(today()).startYear}-04-06`) : null;
  const r = await profitAndLoss(db, { from: from ?? year.start, to: to ?? year.end, entityIds: key.entity_ids });
  return {
    from: r.from, to: r.to, total: totals(r.household),
    owners: r.entities.map((e) => ({ entity_id: e.entity_id, name: e.name, ...totals(e.totals), properties: e.properties.map((p) => ({ property_id: p.property_id, name: p.name, ...totals(p) })) })),
  };
}
