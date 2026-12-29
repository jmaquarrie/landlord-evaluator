// Rental rules for England: the landlord register, rent increases, pet requests and required papers.
// The dates come from src/lib/rentalLaw.js; this file reads the records and saves what was done.
import * as law from '../../../src/lib/rentalLaw.js';
import { calendarDay } from '../../../src/lib/calendar.js';
import { assertCan } from './access.js';
import { createApproval } from './approvals.js';
import { locate, normalisePostcode } from './areaData.js';
import { audit } from './audit.js';
import { fill, firstName } from './chasers.js';
import { badRequest, notFound } from './errors.js';
import { newId } from './ids.js';
import { getRecord, resource, updateRecord } from './records.js';
import { latestSettings } from './settings.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const money = (n) => `£${Number(n).toLocaleString('en-GB', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const ukDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const PER = { weekly: 'a week', four_weekly: 'every 4 weeks', monthly: 'a month', quarterly: 'a quarter', annual: 'a year' };

function date(value, label, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw badRequest(`${label} is needed`);
    return null;
  }
  const s = String(value);
  if (!ISO.test(s) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw badRequest(`${label} is not a date`);
  return s;
}
const text = (v, max = 300) => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);

/** Properties in England with their registration, region and whether they are let. No network. */
async function propertyRows(db, { ids = null, propertyId = null }) {
  const values = [];
  // Serviced accommodation and commercial lets are not assured tenancies.
  const where = ["p.nation = 'england'", "p.status <> 'sold'", "COALESCE(p.strategy, 'single_let') NOT IN ('sa', 'commercial')"];
  if (ids) where.push(`p.entity_id = ANY($${values.push(ids)})`);
  if (propertyId) where.push(`p.id = $${values.push(propertyId)}`);
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.postcode, p.entity_id, p.strategy, p.status, e.name AS entity_name,
            r.number, r.registered_on, r.details_on, r.region AS picked_region, r.not_needed,
            l.number AS landlord_number, l.renews_on,
            EXISTS (SELECT 1 FROM tenancies t WHERE t.property_id = p.id AND t.status IN ('current', 'periodic')) AS has_tenancy
       FROM properties p JOIN entities e ON e.id = p.entity_id
       LEFT JOIN property_registrations r ON r.property_id = p.id
       LEFT JOIN landlord_registrations l ON l.entity_id = p.entity_id
      WHERE ${where.join(' AND ')} ORDER BY p.name`, values);
  const keys = rows.map((p) => normalisePostcode(p.postcode)).filter(Boolean).map((pc) => `pc:${pc}`);
  const found = keys.length ? (await db.query("SELECT key, data->>'region' AS region FROM area_lookups WHERE key = ANY($1)", [keys])).rows : [];
  const regions = Object.fromEntries(found.map((r) => [r.key, r.region]));
  return rows.map((p) => ({ ...p, region: p.picked_region || regions[`pc:${normalisePostcode(p.postcode)}`] || null, is_let: p.has_tenancy || p.status === 'let' }));
}

/** Look up the region of any postcode not seen before. Failures are left for the next run. */
export async function warmRegions(db, { fetchImpl = fetch } = {}) {
  const { rows } = await db.query("SELECT DISTINCT postcode FROM properties WHERE nation = 'england' AND status <> 'sold' AND postcode IS NOT NULL");
  const codes = [...new Set(rows.map((r) => normalisePostcode(r.postcode)).filter(Boolean))];
  const known = new Set((await db.query('SELECT key FROM area_lookups WHERE key = ANY($1)', [codes.map((c) => `pc:${c}`)])).rows.map((r) => r.key));
  for (const pc of codes.filter((c) => !known.has(`pc:${c}`)).slice(0, 25)) {
    try { await locate(db, pc, { fetchImpl }); } catch { /* tried again next time */ }
  }
}

async function requestRows(db, { ids = null, propertyId = null, open = false }) {
  const values = [];
  const where = ["p.nation = 'england'", "p.status <> 'sold'"];
  if (open) where.push("q.status = 'open'");
  if (ids) where.push(`p.entity_id = ANY($${values.push(ids)})`);
  if (propertyId) where.push(`p.id = $${values.push(propertyId)}`);
  return (await db.query(
    `SELECT q.*, t.property_id, t.tenants, t.rent, t.rent_frequency, p.name AS property_name, p.entity_id
       FROM tenancy_requests q JOIN tenancies t ON t.id = q.tenancy_id JOIN properties p ON p.id = t.property_id
      WHERE ${where.join(' AND ')} ORDER BY q.created_at DESC`, values)).rows;
}

/** The next step on a request and its date. */
export function requestStep(q, rules = {}, on) {
  if (q.status !== 'open') return { step: q.status, due: null };
  const d = q.data;
  if (q.kind === 'pet') {
    const due = law.petReplyBy(d, { days: rules.petReplyDays, extra: rules.petExtraDays });
    return due ? { step: 'reply', due } : { step: 'waiting', due: null };
  }
  if (!d.given_on) return { step: 'give', due: d.give_by };
  return { step: d.starts_on <= on ? 'update' : 'given', due: d.starts_on };
}

async function lastIncrease(db, tenancyId) {
  return (await db.query("SELECT max(data->>'starts_on') AS d FROM tenancy_requests WHERE tenancy_id = $1 AND kind = 'rent' AND status = 'done'", [tenancyId])).rows[0].d;
}

export async function rentalRules(db, { ids = null, propertyId = null, on = calendarDay(new Date()) }) {
  const cfg = await latestSettings(db);
  const rules = cfg.rental_law || {};
  const register = cfg.rental_register || {};
  const properties = (await propertyRows(db, { ids, propertyId })).map((p) => ({
    ...p,
    ...law.registerState({ registration: p, region: p.region, isLet: p.is_let, register, detailsDays: rules.registerDetailsDays, on }),
    fee: p.registered_on || p.not_needed ? null : law.registerFee({ on, renewsOn: p.renews_on, fee: rules.registerFeeGbp, chargesFrom: register.chargesFrom }),
  }));
  const propIds = properties.map((p) => p.id);
  const byId = Object.fromEntries(properties.map((p) => [p.id, p]));
  const tenancies = propIds.length ? (await db.query("SELECT * FROM tenancies WHERE property_id = ANY($1) AND status <> 'ended' ORDER BY start_on DESC NULLS LAST", [propIds])).rows : [];
  const out = [];
  for (const t of tenancies) {
    const last = await lastIncrease(db, t.id);
    out.push({
      id: t.id, property_id: t.property_id, property_name: byId[t.property_id].name, tenants: t.tenants, start_on: t.start_on, status: t.status,
      rent: t.rent, rent_frequency: t.rent_frequency, rent_due_day: t.rent_due_day, deposit: t.deposit, deposit_protected_on: t.deposit_protected_on,
      prescribed_info_on: t.prescribed_info_on, terms_given_on: t.terms_given_on, terms: law.termsDue(t.start_on), last_increase: last,
      next_increase: law.rentIncrease({ tenancy: t, lastIncrease: last, noticeOn: on, noticeMonths: rules.rentNoticeMonths }),
    });
  }
  const requests = (await requestRows(db, { ids, propertyId })).map((q) => ({ ...q, ...requestStep(q, rules, on) }));
  return { on, rules, register, grounds: cfg.possession_grounds || [], properties, tenancies: out, requests };
}

const canChange = async (db, propertyId, access) => {
  const p = await getRecord(db, 'properties', propertyId, { access });
  await assertCan(db, resource('properties'), access, p, 'write');
  if (p.nation !== 'england') throw badRequest('These rules are for England');
  return p;
};

export async function saveRegistration(db, propertyId, body, { access }) {
  const p = await canChange(db, propertyId, access);
  const row = {
    number: text(body.number, 40)?.toUpperCase() ?? null, registered_on: date(body.registered_on, 'Registered on'), details_on: date(body.details_on, 'Details given on'),
    region: text(body.region, 60), not_needed: text(body.not_needed),
  };
  if (row.number && !/^P-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(row.number)) throw badRequest('A property number looks like P-XXXX-XXXX');
  if (row.number && !row.registered_on) throw badRequest('Add the date it was registered');
  if (row.details_on && !row.registered_on) throw badRequest('Add the date it was registered');
  const cfg = await latestSettings(db);
  if (row.region && !law.regionDates(cfg.rental_register, row.region)) throw badRequest('Choose a region from the list');
  return db.transaction(async (tx) => {
    const before = (await tx.query('SELECT * FROM property_registrations WHERE property_id = $1', [propertyId])).rows[0] || null;
    const after = (await tx.query(
      `INSERT INTO property_registrations (property_id, number, registered_on, details_on, region, not_needed) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (property_id) DO UPDATE SET number=$2, registered_on=$3, details_on=$4, region=$5, not_needed=$6, updated_at=now() RETURNING *`,
      [propertyId, row.number, row.registered_on, row.details_on, row.region, row.not_needed])).rows[0];
    await audit(tx, { actor: access.actor, action: before ? 'update' : 'create', recordType: 'property_registration', recordId: propertyId, before, after });
    // The first property sets the renewal date for the whole account.
    if (row.registered_on) {
      const made = (await tx.query(
        `INSERT INTO landlord_registrations (entity_id, renews_on) VALUES ($1,$2)
         ON CONFLICT (entity_id) DO UPDATE SET renews_on = $2, updated_at = now() WHERE landlord_registrations.renews_on IS NULL RETURNING *`,
        [p.entity_id, law.addMonths(row.registered_on, 12)])).rows[0];
      if (made) await audit(tx, { actor: access.actor, action: 'update', recordType: 'landlord_registration', recordId: p.entity_id, after: made });
    }
    return after;
  });
}

export async function saveLandlord(db, entityId, body, { access }) {
  const e = await getRecord(db, 'entities', entityId, { access });
  await assertCan(db, resource('entities'), access, e, 'write');
  const number = text(body.number, 40)?.toUpperCase() ?? null;
  if (number && !/^L-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(number)) throw badRequest('A landlord number looks like L-XXXX-XXXX');
  const renews = date(body.renews_on, 'Renews on');
  return db.transaction(async (tx) => {
    const before = (await tx.query('SELECT * FROM landlord_registrations WHERE entity_id = $1', [entityId])).rows[0] || null;
    const after = (await tx.query(
      `INSERT INTO landlord_registrations (entity_id, number, renews_on) VALUES ($1,$2,$3)
       ON CONFLICT (entity_id) DO UPDATE SET number=$2, renews_on=$3, updated_at=now() RETURNING *`, [entityId, number, renews])).rows[0];
    await audit(tx, { actor: access.actor, action: before ? 'update' : 'create', recordType: 'landlord_registration', recordId: entityId, before, after });
    return after;
  });
}

async function cleanRequest(db, kind, body, tenancy, rules, on) {
  if (kind === 'pet') {
    const d = {
      pet: text(body.pet), asked_on: date(body.asked_on, 'Asked on', { required: true }), info_asked_on: date(body.info_asked_on, 'Information asked for on'),
      info_given_on: date(body.info_given_on, 'Information given on'), agreed_until: date(body.agreed_until, 'Agreed later date'),
      answer: ['yes', 'no'].includes(body.answer) ? body.answer : null, reason: text(body.reason, 1000), answered_on: date(body.answered_on, 'Answered on'),
    };
    if (!d.pet) throw badRequest('Say what pet was asked for');
    if (d.asked_on > on) throw badRequest('Asked on is in the future');
    if (d.info_given_on && !d.info_asked_on) throw badRequest('Add the date you asked for more information');
    if (d.answer === 'no' && !d.reason) throw badRequest('Give the reason. A refusal must be reasonable and in writing');
    return d;
  }
  const rent = Math.round(Number(String(body.rent ?? '').replace(/[£,\s]/g, '')) * 100) / 100;
  if (!(rent > 0)) throw badRequest('Enter the new rent');
  if (tenancy.rent == null) throw badRequest('Add the current rent to the tenancy first');
  if (rent <= Number(tenancy.rent)) throw badRequest('The new rent must be higher than the rent now');
  const given = date(body.given_on, 'Form 4A given on');
  if (given && given > on) throw badRequest('Form 4A can’t be given in the future');
  const prior = date(body.last_increase, 'Last increase');
  const recorded = await lastIncrease(db, tenancy.id);
  const { earliest, because } = law.rentIncrease({ tenancy, lastIncrease: [prior, recorded].filter(Boolean).sort().at(-1), noticeOn: given || on, noticeMonths: rules.rentNoticeMonths });
  const starts = date(body.starts_on, 'New rent starts') || earliest;
  if (starts < earliest) throw badRequest(`The new rent can’t start before ${ukDate(earliest)}: ${because}, at the start of a rent period`);
  return { rent, from: Number(tenancy.rent), starts_on: starts, last_increase: prior, given_on: given, give_by: law.noticeBy(starts, rules.rentNoticeMonths) };
}

async function openRequest(db, id, access) {
  const q = (await db.query('SELECT q.*, t.property_id FROM tenancy_requests q JOIN tenancies t ON t.id = q.tenancy_id WHERE q.id = $1', [id])).rows[0];
  if (!q) throw notFound('Request not found');
  await canChange(db, q.property_id, access);
  if (q.status !== 'open') throw badRequest('This is already closed');
  return q;
}

export async function createRequest(db, body, { access, on = calendarDay(new Date()) }) {
  if (!['pet', 'rent'].includes(body.kind)) throw badRequest('Choose a pet request or a rent increase');
  const t = await getRecord(db, 'tenancies', String(body.tenancy_id || ''), { access });
  await canChange(db, t.property_id, access);
  if (t.status === 'ended') throw badRequest('This tenancy has ended');
  const rules = (await latestSettings(db)).rental_law || {};
  const data = await cleanRequest(db, body.kind, body, t, rules, on);
  return db.transaction(async (tx) => {
    await tx.query('SELECT 1 FROM tenancies WHERE id = $1 FOR UPDATE', [t.id]);
    if (body.kind === 'rent' && (await tx.query("SELECT 1 FROM tenancy_requests WHERE tenancy_id=$1 AND kind='rent' AND status='open'", [t.id])).rows.length) throw badRequest('There is already a rent increase in progress for this tenancy');
    const row = (await tx.query('INSERT INTO tenancy_requests (id, tenancy_id, kind, data, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *', [newId(), t.id, body.kind, JSON.stringify(data), access.actor])).rows[0];
    await audit(tx, { actor: access.actor, action: 'create', recordType: 'tenancy_request', recordId: row.id, after: row });
    return row;
  });
}

async function setRequest(tx, q, data, status, access) {
  const after = (await tx.query("UPDATE tenancy_requests SET data=$2, status=$3, updated_at=now() WHERE id=$1 AND status='open' RETURNING *", [q.id, JSON.stringify(data), status])).rows[0];
  if (!after) throw badRequest('This is already closed');
  await audit(tx, { actor: access.actor, action: 'update', recordType: 'tenancy_request', recordId: q.id, before: q, after });
  return after;
}

/** Change an open request. A pet request with an answer and the date it was sent is finished. */
export async function updateRequest(db, id, body, { access, on = calendarDay(new Date()) }) {
  const q = await openRequest(db, id, access);
  const t = await getRecord(db, 'tenancies', q.tenancy_id, { access });
  const rules = (await latestSettings(db)).rental_law || {};
  const data = await cleanRequest(db, q.kind, { ...q.data, ...body }, t, rules, on);
  return db.transaction((tx) => setRequest(tx, q, data, q.kind === 'pet' && data.answer && data.answered_on ? 'done' : 'open', access));
}

export async function cancelRequest(db, id, { access }) {
  const q = await openRequest(db, id, access);
  return db.transaction((tx) => setRequest(tx, q, q.data, 'cancelled', access));
}

/** The new rent has started: put it on the tenancy, so statements are checked against it. */
export async function startRent(db, id, { access, on = calendarDay(new Date()) }) {
  const q = await openRequest(db, id, access);
  if (q.kind !== 'rent') throw badRequest('This is not a rent increase');
  if (!q.data.given_on) throw badRequest('Add the date Form 4A was given first');
  if (q.data.starts_on > on) throw badRequest(`The new rent starts on ${ukDate(q.data.starts_on)}`);
  return db.transaction(async (tx) => {
    const done = await setRequest(tx, q, q.data, 'done', access);
    await updateRecord(tx, 'tenancies', q.tenancy_id, { rent: q.data.rent }, { access });
    return done;
  });
}

/** Draft the email asking the agent to serve the form or answer the tenant. It asks first unless that switch is off. */
export async function draftToAgent(db, id, { access, notify = null, by = {} }) {
  const q = await openRequest(db, id, access);
  const row = (await db.query(
    `SELECT p.id, p.name, t.rent_frequency, a.id AS agent_id, a.name AS agent_name, a.email
       FROM tenancies t JOIN properties p ON p.id = t.property_id LEFT JOIN contacts a ON a.id = COALESCE(t.agent_contact_id, p.letting_agent_id)
      WHERE t.id = $1`, [q.tenancy_id])).rows[0];
  if (!row.email) throw badRequest('Add a letting agent with an email address to this property first');
  const cfg = await latestSettings(db);
  const tpl = cfg.chaser_templates || {};
  const d = q.data;
  if (q.kind === 'pet' && !d.answer) throw badRequest('Choose yes or no first');
  const step = requestStep(q, cfg.rental_law, calendarDay(new Date()));
  const per = PER[row.rent_frequency] || 'a month';
  const vars = {
    agent: firstName(row.agent_name), property: row.name, signoff: tpl.signoff || '',
    ...(q.kind === 'pet'
      ? { asked: ukDate(d.asked_on), pet: d.pet, answer: d.answer, reason: d.reason ? ` The reason is: ${d.reason.replace(/[.\s]+$/, '')}.` : '', due: step.due ? ukDate(step.due) : 'as soon as you can' }
      : { from: `${money(d.from)} ${per}`, to: `${money(d.rent)} ${per}`, starts: ukDate(d.starts_on), giveBy: ukDate(d.give_by) }),
  };
  const key = `tenancy_request:${q.id}`;
  if ((await db.query("SELECT 1 FROM approvals WHERE dedupe_key = $1 AND status IN ('pending', 'approved')", [key])).rows.length) throw badRequest('This email is already waiting in Approvals');
  return createApproval(db, {
    kind: 'email', executor: cfg.chasers?.executor || 'n8n',
    title: q.kind === 'pet' ? `Answer a pet request at ${row.name}` : `Ask ${row.agent_name} to raise the rent at ${row.name}`,
    summary: q.kind === 'pet' ? `${d.pet}: ${d.answer}` : `${vars.from} to ${vars.to} from ${vars.starts}`,
    payload: { to: row.email, subject: fill(tpl[`${q.kind}Subject`], vars), body: fill(tpl[`${q.kind}Body`], vars) },
    record_type: 'property', record_id: row.id, dedupe_key: key,
  }, { actor: access.actor, notify, ...by });
}

export async function saveTermsGiven(db, tenancyIds, givenOn, { access }) {
  const on = date(givenOn, 'Given on', { required: true });
  if (on > calendarDay(new Date())) throw badRequest('Given on is in the future');
  if (!Array.isArray(tenancyIds) || !tenancyIds.length || tenancyIds.length > 200) throw badRequest('Choose at least one tenancy');
  return db.transaction(async (tx) => {
    for (const id of new Set(tenancyIds.map(String))) await updateRecord(tx, 'tenancies', id, { terms_given_on: on }, { access });
    return { updated: new Set(tenancyIds).size };
  });
}

/** What the rules need from you, for Today and the bell. */
export async function rentalAttention(db, { ids, propertyId, on, settings }) {
  const rules = settings.rental_law || {};
  const register = settings.rental_register || {};
  if (!register.regions) return [];
  const items = [];
  const props = await propertyRows(db, { ids, propertyId });
  const groups = new Map();
  const renewals = new Map();
  for (const p of props) {
    const s = law.registerState({ registration: p, region: p.region, isLet: p.is_let, register, detailsDays: rules.registerDetailsDays, on });
    if (s.state === 'details') items.push({ key: `rules_details:${p.id}`, record_type: 'property', id: p.id, entity_id: p.entity_id, property_id: p.id, due_on: s.due, soon: 14, title: `Finish the register entry · ${p.name}`, detail: 'Certificates and tenancy details still to add', tab: 'register' });
    if (['late', 'open', 'soon'].includes(s.state) && s.deadline <= law.addDays(on, rules.registerRemindDays ?? 90)) {
      const k = `${p.entity_id}:${s.deadline}`;
      if (!groups.has(k)) groups.set(k, { ...s, region: p.region, entity_id: p.entity_id, entity: p.entity_name, list: [] });
      groups.get(k).list.push(p);
    }
    if (p.renews_on && p.registered_on) renewals.set(p.entity_id, p);
  }
  for (const [k, g] of groups) {
    const one = g.list.length === 1 ? g.list[0] : null;
    items.push({ key: `rules_register:${k}`, record_type: one ? 'property' : 'entity', id: one ? one.id : g.entity_id, entity_id: g.entity_id, property_id: one?.id || null, due_on: g.deadline, soon: 30,
      title: one ? `Register with the landlord register · ${one.name}` : `Register ${g.list.length} properties with the landlord register`, detail: `${g.entity} · ${g.region}`, tab: 'register' });
  }
  if (!propertyId) {
    for (const p of renewals.values()) {
      if (p.renews_on <= law.addDays(on, rules.renewalRemindDays ?? 30)) items.push({ key: `rules_renew:${p.entity_id}`, record_type: 'entity', id: p.entity_id, entity_id: p.entity_id, property_id: null, due_on: p.renews_on, soon: 30, title: `Renew the landlord register · ${p.entity_name}`, detail: 'The fee is per property', tab: 'register' });
    }
  }
  for (const q of await requestRows(db, { ids, propertyId, open: true })) {
    const s = requestStep(q, rules, on);
    if (!s.due) continue;
    const say = {
      reply: ['Answer the pet request', 'A written answer is due'], give: ['Give Form 4A', 'Last day to give notice for the new rent'],
      update: ['New rent has started', 'Update the rent on the tenancy'],
    }[s.step];
    if (!say || s.due > law.addDays(on, 30)) continue;
    items.push({ key: `rules_request:${q.id}`, record_type: 'tenancy_request', id: q.id, entity_id: q.entity_id, property_id: q.property_id, due_on: s.due, soon: 10, title: `${say[0]} · ${q.property_name}`, detail: say[1], tab: 'requests' });
  }
  // One line however many tenancies: it is one job.
  const propIds = props.map((p) => p.id);
  const gaps = propIds.length ? (await db.query("SELECT t.id, t.start_on, t.property_id, p.entity_id, p.name FROM tenancies t JOIN properties p ON p.id = t.property_id WHERE t.property_id = ANY($1) AND t.status IN ('current', 'periodic') AND t.start_on IS NOT NULL AND t.terms_given_on IS NULL", [propIds])).rows : [];
  const byEntity = Map.groupBy ? Map.groupBy(gaps, (g) => g.entity_id) : gaps.reduce((m, g) => m.set(g.entity_id, [...(m.get(g.entity_id) || []), g]), new Map());
  for (const [entityId, list] of byEntity) {
    const one = list.length === 1 ? list[0] : null;
    items.push({ key: `rules_terms:${entityId}`, record_type: one ? 'tenancy' : 'entity', id: one ? one.id : entityId, entity_id: entityId, property_id: one?.property_id || null, due_on: null, soon: 0,
      title: one ? `Check the tenant has their rental terms · ${one.name}` : `Check ${list.length} tenants have their rental terms`, detail: 'Record the date they were given. Fines can reach £7,000', tab: 'papers' });
  }
  return items;
}
