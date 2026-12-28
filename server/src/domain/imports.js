// CSV imports: money lines (bank or FreeAgent export), certificates, tenancies. Every import runs
// as a preview first (dryRun) showing what each row would become; then the same call without
// dryRun saves the rows that are fine. Money lines are deduped by a fingerprint, so importing
// the same file twice adds nothing.
import { createHash } from 'node:crypto';
import { csvObjects, money, pickHeader, ukDate } from '../../../src/lib/csv.js';
import { suggestCapitalRevenue } from '../../../src/lib/capitalRevenue.js';
import { badRequest } from './errors.js';
import { createRecord, ownerOn } from './records.js';
import { latestSettings } from './settings.js';
import { activeWording, applyWording } from './learning.js';
import { matchProperty, phraseOf } from './statementParser.js';

const MAX_ROWS = 5000;

export const IMPORT_FIELDS = {
  ledger: {
    date: ['Date', 'Transaction date', 'Dated on', 'Posted'],
    amount: ['Amount', 'Value', 'Gross value', 'Amount (GBP)'],
    paidIn: ['Paid in', 'Money in', 'Credit', 'In'],
    paidOut: ['Paid out', 'Money out', 'Debit', 'Out'],
    description: ['Description', 'Details', 'Memo', 'Narrative', 'Reference', 'Name'],
    category: ['Category', 'Account', 'Nominal'],
    property: ['Property', 'Address'],
  },
  compliance: {
    property: ['Property', 'Address', 'Postcode'],
    check: ['Check', 'Certificate', 'Type', 'Item'],
    last_done: ['Last done', 'Done', 'Issued', 'Date done', 'Inspection date'],
    next_due: ['Next due', 'Due', 'Expires', 'Expiry', 'Expiry date'],
    notes: ['Notes', 'Reference', 'Certificate number'],
  },
  tenancies: {
    property: ['Property', 'Address', 'Postcode'],
    tenants: ['Tenants', 'Tenant', 'Names'],
    rent: ['Rent', 'Rent amount', 'Monthly rent'],
    rent_frequency: ['Frequency', 'Rent frequency', 'Period'],
    start_on: ['Start', 'Start date', 'Move in'],
    fixed_term_end: ['Fixed term end', 'End', 'End date'],
    deposit: ['Deposit'],
    deposit_scheme: ['Scheme', 'Deposit scheme'],
    deposit_ref: ['Deposit reference', 'Deposit ref'],
  },
};

const FREQ = { week: 'weekly', weekly: 'weekly', pw: 'weekly', '4 weekly': 'four_weekly', 'four weekly': 'four_weekly', month: 'monthly', monthly: 'monthly', pcm: 'monthly', quarter: 'quarterly', quarterly: 'quarterly', year: 'annual', annual: 'annual', yearly: 'annual', pa: 'annual' };

function findProperty(value, properties) {
  const v = String(value || '').trim();
  if (!v) return null;
  const exact = properties.find((p) => p.name.toLowerCase() === v.toLowerCase());
  return exact || matchProperty(v, properties);
}

/** The mapping actually used: given columns win, then a guess from the header names. */
export function mappingFor(kind, headers, given = {}) {
  const fields = IMPORT_FIELDS[kind];
  if (!fields) throw badRequest(`Import kind must be one of: ${Object.keys(IMPORT_FIELDS).join(', ')}`);
  const out = {};
  for (const [f, names] of Object.entries(fields)) {
    const g = given[f];
    out[f] = g && headers.includes(g) ? g : g === '' ? null : pickHeader(headers, names);
  }
  // A single "Amount" column wins over in/out columns when both are found.
  if (kind === 'ledger' && out.amount && out.amount === out.paidIn) out.paidIn = null;
  return out;
}

const fingerprint = (...parts) => createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20);

export async function runImport(db, kind, { csv, mapping: given = {}, entity_id = null, property_id = null, source = 'csv', dryRun = true, access, actor }) {
  if (!csv || typeof csv !== 'string') throw badRequest('csv (the file text) is required');
  const { headers, rows } = csvObjects(csv);
  if (!rows.length) throw badRequest('No rows found under the header line');
  if (rows.length > MAX_ROWS) throw badRequest(`At most ${MAX_ROWS} rows at a time`);
  const mapping = mappingFor(kind, headers, given);
  const properties = (await db.query('SELECT id, name, address, postcode, entity_id, nation, acquired_on FROM properties ORDER BY name')).rows;
  const settings = await latestSettings(db);
  const out = [];

  if (kind === 'ledger') {
    if (!mapping.date || !(mapping.amount || mapping.paidIn || mapping.paidOut) || !mapping.description) throw badRequest('Need a date, an amount (or paid in / paid out) and a description column');
    const learned = applyWording(settings.statement_rules || {}, properties, await activeWording(db));
    const keywords = learned.rules.keywords || [];
    const cr = settings.capital_revenue || {};
    const existing = new Set((await db.query('SELECT entity_id, external_ref FROM ledger_lines WHERE source = $1 AND external_ref IS NOT NULL', [source])).rows.map((r) => `${r.entity_id}|${r.external_ref}`));
    for (const [i, r] of rows.entries()) {
      const date = ukDate(r[mapping.date]);
      let amount = mapping.amount ? money(r[mapping.amount]) : null;
      if (amount == null) {
        const pin = mapping.paidIn ? money(r[mapping.paidIn]) : null;
        const pout = mapping.paidOut ? money(r[mapping.paidOut]) : null;
        amount = pin ? Math.abs(pin) : pout ? -Math.abs(pout) : null;
      }
      const description = String(r[mapping.description] || '').slice(0, 300);
      const prop = (mapping.property && findProperty(r[mapping.property], properties)) || (property_id ? properties.find((p) => p.id === property_id) : null);
      const entity = prop && date ? (await ownerOn(db, prop.id, date)) || prop.entity_id : entity_id;
      const errors = [];
      if (!date) errors.push('date not understood');
      if (amount == null || amount === 0) errors.push('no amount');
      if (!entity) errors.push('choose an entity, or add a property column');
      const words = ` ${phraseOf(description, 40) || ''} `;
      const lower = description.toLowerCase();
      const rule = keywords.find((k) => (k.learned ? words.includes(` ${k.match} `) : lower.includes(String(k.match).toLowerCase())));
      const category = (mapping.category && r[mapping.category]) || rule?.category || 'Other';
      const guess = suggestCapitalRevenue({ category, description, amount }, cr);
      const ref = fingerprint(date, amount, description.toLowerCase());
      const duplicate = entity && existing.has(`${entity}|${ref}`);
      existing.add(`${entity}|${ref}`);
      out.push({
        line: i + 2, ok: !errors.length && !duplicate, duplicate: !!duplicate, errors,
        record: { entity_id: entity, property_id: prop?.id ?? null, date, amount, description, category, capital_or_revenue: rule?.capital_or_revenue || (guess.sure ? guess.value : null), source, external_ref: ref },
        property: prop?.name || null,
      });
    }
  } else if (kind === 'compliance') {
    if (!mapping.property || !mapping.check) throw badRequest('Need a property and a check column');
    const rules = settings.compliance_rules || [];
    for (const [i, r] of rows.entries()) {
      const prop = findProperty(r[mapping.property], properties);
      const want = String(r[mapping.check] || '').toLowerCase();
      const rule = rules.find((x) => x.key === want || x.label.toLowerCase() === want) || rules.find((x) => want && (x.label.toLowerCase().includes(want) || want.includes(x.label.toLowerCase()) || want.includes(x.key.replace(/_/g, ' '))));
      const errors = [];
      if (!prop) errors.push('property not found');
      if (!rule) errors.push('check not found in Settings › Portfolio › Compliance rules');
      const last = mapping.last_done ? ukDate(r[mapping.last_done]) : null;
      const next = mapping.next_due ? ukDate(r[mapping.next_due]) : null;
      if (!last && !next) errors.push('no dates');
      out.push({ line: i + 2, ok: !errors.length, errors, property: prop?.name || null, record: { property_id: prop?.id, rule_key: rule?.key, last_done: last, next_due: next, status: 'ok', notes: mapping.notes ? r[mapping.notes] || null : null } });
    }
  } else if (kind === 'tenancies') {
    if (!mapping.property) throw badRequest('Need a property column');
    for (const [i, r] of rows.entries()) {
      const prop = findProperty(r[mapping.property], properties);
      const errors = [];
      if (!prop) errors.push('property not found');
      const freq = mapping.rent_frequency ? FREQ[String(r[mapping.rent_frequency] || '').toLowerCase().trim()] : null;
      const rec = {
        property_id: prop?.id, status: 'current',
        tenants: mapping.tenants ? String(r[mapping.tenants] || '').split(/[;&]| and /).map((s) => s.trim()).filter(Boolean) : [],
        rent: mapping.rent ? money(r[mapping.rent]) : null, rent_frequency: freq || 'monthly',
        start_on: mapping.start_on ? ukDate(r[mapping.start_on]) : null, fixed_term_end: mapping.fixed_term_end ? ukDate(r[mapping.fixed_term_end]) : null,
        deposit: mapping.deposit ? money(r[mapping.deposit]) : null,
        deposit_scheme: mapping.deposit_scheme ? r[mapping.deposit_scheme] || null : null, deposit_ref: mapping.deposit_ref ? r[mapping.deposit_ref] || null : null,
      };
      if (!rec.rent) errors.push('no rent');
      out.push({ line: i + 2, ok: !errors.length, errors, property: prop?.name || null, record: rec });
    }
  }

  const result = { kind, headers, mapping, rows: out, counts: { total: out.length, ok: out.filter((r) => r.ok).length, duplicate: out.filter((r) => r.duplicate).length, errors: out.filter((r) => r.errors.length).length } };
  if (dryRun) return { ...result, rows: out.slice(0, 500), dryRun: true };
  let saved = 0;
  const failed = [];
  const path = { ledger: 'ledger', compliance: 'compliance', tenancies: 'tenancies' }[kind];
  for (const r of out.filter((x) => x.ok)) {
    try {
      await createRecord(db, path, r.record, { access: { ...access, actor } });
      saved++;
    } catch (e) {
      failed.push({ line: r.line, error: e.message });
    }
  }
  return { ...result, rows: undefined, saved, failed, dryRun: false };
}
