// What an outside agent can change, when an owner has allowed that kind of record on its key.
//
// - Every field is listed by name, and a key must also be able to read a field to change it.
// - It can't delete, archive, approve, send, or start anything, or move a record to another owner.
// - Records a recipe uses to contact people stay locked while any recipe calls or texts without asking first.
// - Bank and FreeAgent money, owners, users and settings are not here and can't be allowed. Recipes are in recipes.js.
import { dealStages } from '../../../src/lib/defaults.js';
import { isLossStage } from '../../../src/lib/dealRetention.js';
import { newDeal } from '../../../src/lib/newDeal.js';
import { FULL_ACCESS, forbidden } from '../domain/access.js';
import { HttpError, badRequest } from '../domain/errors.js';
import { newId, today } from '../domain/ids.js';
import { createRecord, updateRecord } from '../domain/records.js';
import { contactsWithoutAsking } from '../domain/recipes/askFirst.js';
import { setting } from '../domain/settings.js';
import { TYPES, accessOfKey, fieldsFor, getRecord } from './data.js';

export const MAX_CHANGES_A_DAY = 200;

const text = (max = 200) => ({ kind: 'text', max });
const long = text(5000);
const date = { kind: 'date' };
const money = { kind: 'number', min: 0, max: 1e9 };
const percent = { kind: 'number', min: 0, max: 100 };
const whole = (min, max) => ({ kind: 'number', min, max, whole: true });
const list = { kind: 'list' };
const oneOf = (...options) => ({ kind: 'choice', options });
const FREQUENCY = oneOf('weekly', 'four_weekly', 'monthly', 'quarterly', 'annual');
// Can be filled in when empty. Changing one that is there could send your next message to someone else.
const onceOnly = (spec) => ({ ...spec, once: true });

// links: records it belongs to, set when adding and never changed after. reaches: a recipe can contact people from it.
export const EDITS = {
  properties: { label: 'Properties', reaches: true, links: { entity_id: 'entities' }, required: ['entity_id', 'name'],
    fields: { name: text(), address: text(500), postcode: text(12), nation: oneOf('england', 'scotland', 'wales', 'ni'), tenure: text(40), strategy: oneOf('single_let', 'hmo', 'sa', 'commercial', 'other'), beds: whole(0, 30), acquired_on: date, purchase_price: money, purchase_costs: money } },
  compliance: { label: 'Certificates and checks', reaches: true, links: { property_id: 'properties' }, required: ['property_id', 'rule_key'], addOnly: { rule_key: text(60) },
    fields: { last_done: date, next_due: date, status: oneOf('ok', 'requested', 'missing', 'not_needed'), notes: long } },
  tenancies: { label: 'Tenancies', reaches: true, links: { property_id: 'properties' }, required: ['property_id'],
    fields: { status: oneOf('upcoming', 'current', 'periodic', 'ended'), start_on: date, fixed_term_end: date, ended_on: date, rent: money, rent_frequency: FREQUENCY, rent_due_day: whole(1, 31), deposit: money, deposit_scheme: text(80), tenants: list, notes: long } },
  insurance: { label: 'Insurance', reaches: true, links: { entity_id: 'entities', property_id: 'properties' }, required: ['entity_id', 'insurer'],
    fields: { insurer: text(), renews_on: date, premium: money, sum_insured: money, rebuild_cost: money, notes: long } },
  loans: { label: 'Loans', reaches: true, links: { entity_id: 'entities', property_id: 'properties' }, required: ['entity_id', 'lender'],
    fields: { lender: text(), product: text(), balance: money, rate: percent, rate_type: oneOf('fixed', 'tracker', 'variable', 'bridging'), revert_rate: percent, repayment_type: oneOf('interest_only', 'repayment'), monthly_payment: money, fixed_until: date, term_end: date, notes: long } },
  valuations: { label: 'Valuations', links: { property_id: 'properties' }, required: ['property_id', 'valued_on', 'amount'],
    fields: { valued_on: date, amount: { ...money, min: 1 }, source: oneOf('purchase', 'surveyor', 'lender', 'agent', 'estimate', 'index'), notes: long } },
  projects: { label: 'Projects', links: { entity_id: 'entities', property_id: 'properties' }, required: ['entity_id', 'name'],
    fields: { name: text(), stage: text(80) } },
  tasks: { label: 'Tasks', links: { project_id: 'projects', parent_id: 'tasks' }, required: ['project_id', 'name'],
    fields: { name: text(), stage: text(80), work_state: oneOf('todo', 'active', 'waiting'), priority: oneOf('urgent', 'high', 'normal', 'low'), due_on: date, done_at: date, description: long } },
  deals: { label: 'Deals', links: {}, required: ['address'], data: ['address', 'postcode', 'askingPrice', 'beds', 'baths', 'notes'],
    fields: { stage: text(80), address: text(500), postcode: text(12), askingPrice: money, beds: whole(0, 30), baths: whole(0, 30), notes: long } },
  contacts: { label: 'Contacts', reaches: true, links: { company_id: 'companies' }, required: ['name'],
    fields: { name: text(), kind: text(40), company: text(), trades: list, email: onceOnly({ kind: 'email' }), phone: onceOnly({ kind: 'phone' }), notes: long } },
  companies: { label: 'Companies', reaches: true, links: {}, required: ['name'],
    fields: { name: text(), kind: text(40), address: text(500), website: onceOnly(text(300)), email: onceOnly({ kind: 'email' }), phone: onceOnly({ kind: 'phone' }), notes: long } },
};
export const EDIT_LIST = Object.entries(EDITS).map(([id, e]) => ({ id, label: e.label, area: TYPES[id].area }));

/** The kinds of record this key can change. Losing the area that reads a kind also stops changes to it. */
export const editsFor = (key) => (key.edits || []).filter((t) => Object.hasOwn(EDITS, t) && key.areas.includes(TYPES[t].area));

/** The fields it can set, which are never more than the fields it can read. */
function rules(key, type, adding) {
  if (typeof type !== 'string' || !editsFor(key).includes(type)) throw forbidden(`This key can't change that. It can change: ${editsFor(key).join(', ') || 'nothing'}.`);
  const e = EDITS[type];
  const seen = fieldsFor(key, type);
  return Object.fromEntries(Object.entries({ ...e.fields, ...(adding ? { ...e.addOnly, ...Object.fromEntries(Object.entries(e.links).map(([k, to]) => [k, { kind: 'link', to }])) } : {}) })
    .filter(([k]) => seen.includes(k) || k === 'parent_id'));
}

export function describeEdits(key) {
  const words = (s) => (s.kind === 'choice' ? s.options : s.kind === 'date' ? 'YYYY-MM-DD' : s.kind === 'link' ? `id from ${s.to}` : s.kind === 'text' ? `text up to ${s.max}` : s.kind === 'list' ? 'list of text' : s.kind);
  const all = (type, adding) => Object.fromEntries(Object.entries(rules(key, type, adding)).map(([k, s]) => [k, s.once && !adding ? `${words(s)}, only if empty now` : words(s)]));
  return Object.fromEntries(editsFor(key).map((type) => [type, { change: all(type, false), add: all(type, true), needed_to_add: EDITS[type].required }]));
}

function check(name, spec, v) {
  const bad = (why) => { throw badRequest(`${name}: ${why}`); };
  if (v === null) return null;
  if (spec.kind === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < spec.min || v > spec.max || (spec.whole && !Number.isInteger(v))) bad(`use a ${spec.whole ? 'whole ' : ''}number from ${spec.min} to ${spec.max}.`);
    return v;
  }
  if (spec.kind === 'list') {
    if (!Array.isArray(v) || v.length > 30) bad('use a list of up to 30.');
    return v.map((x) => check(name, text(120), x)).filter(Boolean);
  }
  if (typeof v !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) bad('use plain text.');
  const s = v.trim();
  if (spec.kind === 'choice' && !spec.options.includes(s)) bad(`use one of ${spec.options.join(', ')}.`);
  if (spec.kind === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s)) bad('use a real date, YYYY-MM-DD.');
  if (spec.kind === 'email' && (s.length > 200 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s))) bad('use one email address.');
  if (spec.kind === 'phone' && !/^\+?[\d ()-]{7,24}$/.test(s)) bad('use one phone number.');
  if (s.length > (spec.max || 200)) bad(`use up to ${spec.max || 200} characters.`);
  return s || null;
}

/** Any recipe, switched on or part way through, that could call or text with nobody asked. */
async function recipeThatContacts(tx) {
  const { rows } = await tx.query(`SELECT * FROM recipes r WHERE (r.enabled AND NOT r.is_example)
    OR EXISTS (SELECT 1 FROM recipe_runs u WHERE u.recipe_id = r.id AND NOT u.dry_run AND u.status NOT IN ('completed', 'failed', 'cancelled', 'expired'))`);
  return rows.find((r) => contactsWithoutAsking(r).length);
}

async function dealStage(tx, stage, before) {
  const settings = (await tx.query("SELECT value FROM app_state WHERE key = 'settings'")).rows[0]?.value;
  const stages = dealStages(settings).filter((s) => !isLossStage(s));
  // A lost deal's files are deleted after two weeks.
  if (isLossStage(stage) || (before && isLossStage(before))) throw forbidden('Only a person can drop a deal or bring one back.');
  if (!stages.includes(stage)) throw badRequest(`stage: use one of ${stages.join(', ')}.`);
}

export async function checkChangesLeft(tx, actor) {
  const { n } = (await tx.query("SELECT count(*)::int AS n FROM audit_log WHERE actor = $1 AND at > now() - interval '1 day'", [actor])).rows[0];
  if (n >= MAX_CHANGES_A_DAY) throw new HttpError(429, `This key has made ${MAX_CHANGES_A_DAY} changes in a day. Try again tomorrow.`);
}

export async function saveRecord(tx, key, { type, id, fields }) {
  const adding = id === undefined;
  const e = EDITS[type];
  const allowed = rules(key, type, adding);
  const names = Object.keys(fields || {});
  if (!names.length) throw badRequest('Give at least one field.');
  const values = {};
  for (const name of names) {
    if (!Object.hasOwn(allowed, name)) throw badRequest(`${name.slice(0, 60)} can't be ${adding ? 'set' : 'changed'} on ${type}. Fields: ${Object.keys(allowed).join(', ')}.`);
    values[name] = check(name, allowed[name], fields[name]);
  }
  for (const name of e.required) {
    if (adding && !Object.hasOwn(allowed, name)) throw forbidden(`This key can't add ${type}: it can't see ${name}.`);
    if ((adding || name in values) && (values[name] ?? '') === '') throw badRequest(`${name} is needed.`);
  }
  const access = { ...accessOfKey(key), write: new Set(key.entity_ids) };
  await checkChangesLeft(tx, access.actor);
  if (e.reaches) {
    const r = await recipeThatContacts(tx);
    if (r) throw forbidden(`${e.label} can't be changed from outside while the recipe "${r.name}" calls or texts people without asking first. The owner can add an approval step to it.`);
  }
  // Anything it names must be something it can already see. For a change, so must the record itself.
  for (const [name, to] of Object.entries(e.links)) if (values[name]) await reach(tx, key, to, values[name], name);
  const before = adding ? null : (await getRecord(tx, key, { type, id })).record;
  for (const name of names) {
    if (allowed[name].once && before?.[name] && before[name] !== values[name]) throw forbidden(`Only a person can change ${name === 'email' ? 'an email address' : name === 'phone' ? 'a phone number' : `a ${name}`} that is already there.`);
  }
  if (type === 'compliance' && adding) {
    const keys = ((await setting(tx, 'compliance_rules')) || []).map((r) => r.key);
    if (!keys.includes(values.rule_key)) throw badRequest(`rule_key: use one of ${keys.join(', ')}.`);
  }

  let saved;
  if (type === 'deals') saved = await saveDeal(tx, access, id, values);
  else {
    if (values.done_at) {
      if (values.done_at > today()) throw badRequest('done_at: use today or earlier.');
      const data = adding ? null : (await tx.query('SELECT data FROM tasks WHERE id = $1', [id])).rows[0].data;
      if (['completion', 'refi', 'refi-complete'].includes(data?.key)) throw forbidden('Only a person can confirm a purchase or refinance.');
    }
    saved = adding ? await createRecord(tx, type, values, { access }) : await updateRecord(tx, type, id, values, { access });
  }
  const { record } = await getRecord(tx, key, { type, id: saved.id });
  return { type, record, ...(before ? { was: Object.fromEntries(names.map((k) => [k, before[k] ?? null])) } : {}) };
}

async function reach(tx, key, type, id, name) {
  try { await getRecord(tx, key, { type, id }); } catch (err) {
    if (err instanceof HttpError) throw badRequest(`${name}: no record this key can see has that ID.`);
    throw err;
  }
}

// A deal is normally the owner's alone, so its owner has been checked by getRecord and only these fields are touched.
async function saveDeal(tx, access, id, values) {
  const opts = { access: { ...FULL_ACCESS, actor: access.actor } };
  const { stage, ...data } = values;
  if (id === undefined) {
    if (stage) await dealStage(tx, stage);
    const newDealId = newId();
    const deal = newDeal(newDealId, { ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null)), stage: stage || 'Lead' });
    return createRecord(tx, 'deals', { id: newDealId, stage: deal.stage, data: deal }, opts);
  }
  const d = (await tx.query('SELECT * FROM deals WHERE id = $1 FOR UPDATE', [id])).rows[0];
  const next = { ...d.data, ...data };
  if ('notes' in data) next.notes ??= '';
  if (stage === null) throw badRequest('stage is needed.');
  if (stage && stage !== d.stage) {
    await dealStage(tx, stage, d.stage);
    next.stage = stage;
    next.decisions = [...(Array.isArray(d.data.decisions) ? d.data.decisions : []), { at: new Date().toISOString(), from: d.stage, to: stage, reason: access.actor }];
  }
  return updateRecord(tx, 'deals', id, { stage: stage || d.stage, data: next }, opts);
}
