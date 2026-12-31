import { shortUkDate as ukDate } from '../../../src/lib/ukDate.js';
// Lender pack: the figures (lending.js), the documents a lender asks for, and what is still missing.
// Everything here is a fixed rule. A document is found because it is filed on the right record, or
// because its name says what it is; the owner sees each file and can swap or leave out any of them.
// One pack is always one owner (entity): two owners' papers are never mixed.
import { readFile } from 'node:fs/promises';
import { audit } from './audit.js';
import { badRequest, HttpError, notFound } from './errors.js';
import { today } from './ids.js';
import { lenderPack } from './lending.js';
import { packCsv, packPdf } from './lenderPdf.js';
import { addMonths, latestSettings } from './settings.js';
import { liveOn } from './tenancies.js';
import { zip } from './zip.js';
import { coverage, isPeriod, periodChoices, periodName, wantedMonths } from '../../../src/lib/packPeriods.js';

const MAX_BYTES = 300 * 1024 * 1024;
const TAG = 'pack:';
const PERIOD = 'period:';
const periodsOf = (f, kind) => (f.tags || []).filter((t) => t.startsWith(PERIOD)).map((t) => t.slice(PERIOD.length)).filter((p) => isPeriod(kind, p)).sort();
const num = (v) => Number(v) || 0;
const isCompany = (kind) => ['ltd_company', 'llp'].includes(kind);
const googleOnly = (f) => /^application\/vnd\.google-apps/.test(f.mime || '');
const plain = (s) => ` ${String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
/** Whole words only, so "ast" does not match "past". */
const says = (f, words) => (words || []).some((w) => plain([f.filename, ...(f.tags || [])].join(' ')).includes(plain(w)));
const at = (path, id, tab) => `#/${path}/${encodeURIComponent(id)}${tab ? `/${tab}` : ''}`;

// Records about one thing, where an unnamed scan is a fair answer. A company or a person holds all sorts.
const ONE_THING = ['loan', 'tenancy', 'insurance', 'certificate'];

/** Which files answer one request: chosen by the owner, then named for it, then the newest on its own record. */
export function pickFiles(item, own, loose, wanted = []) {
  const marks = (f) => (f.tags || []).filter((t) => t.startsWith(TAG));
  const chosen = [...own, ...loose].filter((f) => marks(f).includes(TAG + item.key));
  const free = (f) => !marks(f).length;
  const filed = own.filter(free);
  const named = [...filed, ...loose.filter(free)].filter((f) => says(f, item.words) || (item.rule && (f.tags || []).includes(item.rule)));
  const count = Math.max(1, num(item.count));
  const found = [...chosen.map((f) => ({ ...f, how: 'chosen' })), ...named.map((f) => ({ ...f, how: 'name' }))];
  if (!found.length && ONE_THING.includes(item.place)) found.push(...filed.map((f) => ({ ...f, how: 'record' })));
  // One statement can cover several months, or it can take many files, so a count of files says nothing:
  // keep what was chosen and what covers a month that is needed, then a few with no month yet.
  if (item.period) {
    const useful = found.filter((f) => f.how === 'chosen' || periodsOf(f, item.period).some((p) => item.period === 'tax_year' || wanted.includes(p)));
    return [...useful, ...found.filter((f) => !useful.includes(f) && !periodsOf(f, item.period).length).slice(0, Math.max(0, count - useful.length))];
  }
  return found.slice(0, Math.max(count, chosen.length));
}

async function load(db, entityId, on) {
  const q = async (sql, args) => (await db.query(sql, args)).rows;
  const entity = (await q('SELECT * FROM entities WHERE id = $1', [entityId]))[0];
  if (!entity) throw notFound('That owner was not found.');
  const properties = await q("SELECT * FROM properties WHERE entity_id = $1 AND status <> 'sold' ORDER BY name", [entityId]);
  const pids = properties.map((p) => p.id);
  const [people, loans, policies, tenancies, certificates, settings] = await Promise.all([
    q(`SELECT p.id, p.name, s.share FROM entity_shares s JOIN people p ON p.id = s.person_id
        WHERE s.entity_id = $1 AND s.effective_from <= $2 AND (s.effective_to IS NULL OR s.effective_to >= $2) ORDER BY p.name`, [entityId, on]),
    q('SELECT * FROM loans WHERE entity_id = $1 ORDER BY lender', [entityId]),
    q('SELECT * FROM insurance_policies WHERE entity_id = $1 ORDER BY renews_on DESC NULLS LAST', [entityId]),
    q("SELECT * FROM tenancies WHERE property_id = ANY($1) ORDER BY start_on", [pids]),
    q("SELECT * FROM compliance_items WHERE property_id = ANY($1) ORDER BY (status <> 'missing') DESC, next_due DESC NULLS LAST", [pids]),
    latestSettings(db, on),
  ]);
  const on_ = { entity: [entityId], person: people.map((p) => p.id), property: pids, loan: loans.map((l) => l.id), insurance: policies.map((i) => i.id), tenancy: liveOn(tenancies, on).map((t) => t.id), compliance: certificates.map((c) => c.id) };
  const kinds = Object.entries(on_).filter(([, ids]) => ids.length);
  const files = await q(
    `SELECT id, record_type, record_id, filename, mime, size, storage, storage_key, drive_file_id, tags, created_at, text_status FROM attachments
      WHERE storage <> 'link' AND (${kinds.map((_, i) => `(record_type = $${i * 2 + 1} AND record_id = ANY($${i * 2 + 2}))`).join(' OR ')}) ORDER BY created_at DESC, id`,
    kinds.flat());
  return { entity, properties, people, loans, policies, tenancies: liveOn(tenancies, on),
    ended: new Set(tenancies.filter(t => t.ended_on ? t.ended_on < on : t.status === 'ended').map(t => t.property_id)), certificates, settings, files };
}

/** One line for each document to send: what it is, whose it is, and the records it can be filed on. */
function requests(d, scope, on) {
  const out = [];
  const rules = new Map((d.settings.compliance_rules || []).map((r) => [r.key, r]));
  const { entity } = d;
  const page = at('entity', entity.id);
  const add = (item, who, href, own, loose = [], more = {}) => out.push({ item, who, href, own, loose, ...more });
  for (const item of d.settings.lender_pack?.documents || []) {
    if (item.place === 'entity' || (item.place === 'company' && isCompany(entity.kind))) add(item, entity.name, page, [['entity', entity.id]]);
    if (item.place === 'person') for (const p of d.people) add(item, p.name, '#/owners/people', [['person', p.id]]);
    for (const p of scope) {
      const loose = [['property', p.id]];
      const href = (tab) => at('property', p.id, tab);
      if (item.place === 'property') add(item, p.name, href('documents'), loose);
      if (item.place === 'loan') for (const l of d.loans.filter((x) => x.property_id === p.id)) add(item, p.name, href('loans'), [['loan', l.id]], loose, { note: l.lender });
      if (item.place === 'tenancy') for (const t of d.tenancies.filter((x) => x.property_id === p.id)) add(item, p.name, href('tenancy'), [['tenancy', t.id]], loose, { note: (t.tenants || []).join(' and ') || null });
      if (item.place === 'insurance') {
        // A policy can cover one property, or all of them.
        const live = d.policies.filter((i) => !i.renews_on || i.renews_on >= on);
        const policy = live.find((i) => i.property_id === p.id) || live.find((i) => !i.property_id);
        add(item, p.name, href('insurance'), policy ? [['insurance', policy.id]] : [], loose, { note: policy?.insurer || null });
      }
      if (item.place === 'certificate') {
        const rule = rules.get(item.rule);
        const rows = d.certificates.filter((c) => c.property_id === p.id && c.rule_key === item.rule);
        if (rows.some((c) => c.status === 'not_needed') || (rule?.nations && !rule.nations.includes(p.nation))) continue;
        const cert = rows[0];
        const ranOut = cert?.next_due && cert.next_due < on;
        add(item, p.name, href('compliance'), cert ? [['compliance', cert.id]] : [], loose, { problem: ranOut ? `Ran out ${ukDate(cert.next_due)}` : null });
      }
    }
  }
  return out;
}

/** What a lender would question in the figures. `must`: the pack is wrong or incomplete without it. */
function figureGaps(d, sheet, on) {
  const gaps = [];
  const add = (must, who, text, href) => gaps.push({ must, who, text, href });
  const { entity: e, settings } = d;
  const page = at('entity', e.id);
  const share = d.people.reduce((t, p) => t + num(p.share), 0);
  if (!d.people.length) add(true, e.name, 'No owners recorded.', '#/owners');
  else if (Math.abs(share - 1) > 0.001) add(true, e.name, `Shares add up to ${Math.round(share * 1000) / 10}%, not 100%.`, page);
  if (!sheet.totals.cashKnown) add(true, e.name, 'Cash is not recorded, so it is left out of net assets.', page);
  if (isCompany(e.kind) && !e.company_number) add(false, e.name, 'No company number.', page);
  if (e.accounts_due && e.accounts_due < on) add(true, e.name, `Company accounts were due ${ukDate(e.accounts_due)}.`, page);
  const cfg = settings.capital_planner || {};
  const cover = num(isCompany(e.kind) ? cfg.icrCompanyPercent : cfg.icrPersonalPercent);
  const stress = num(cfg.stressRatePercent);
  const oldest = num(settings.lender_pack?.valuationMonths) ? addMonths(on, -num(settings.lender_pack.valuationMonths)) : null;
  for (const p of d.properties) {
    const row = sheet.schedule.find((x) => x.property_id === p.id);
    const go = (tab) => at('property', p.id, tab);
    const loans = d.loans.filter((l) => l.property_id === p.id);
    if (!p.address) add(true, p.name, 'No full address.', go());
    if (!p.postcode) add(true, p.name, 'No postcode.', go());
    if (!p.acquired_on || p.purchase_price == null) add(false, p.name, `No ${[!p.acquired_on && 'purchase date', p.purchase_price == null && 'purchase price'].filter(Boolean).join(' or ')}.`, go());
    if (row.value == null) add(true, p.name, 'No value. Add a valuation.', go('value'));
    else if (row.valueSource === 'purchase price') add(false, p.name, 'The value is what you paid. Add a valuation.', go('value'));
    else if (oldest && row.valuedOn < oldest) add(false, p.name, `The valuation is from ${ukDate(row.valuedOn)}.`, go('value'));
    if (!row.rent && (!d.ended.has(p.id) || d.tenancies.some(t => t.property_id === p.id))) add(true, p.name, 'No rent from a current tenancy.', go('tenancy'));
    for (const l of loans) {
      const missing = [l.balance == null && 'balance', l.rate == null && 'rate', !l.term_end && 'end date'].filter(Boolean);
      if (missing.length) add(missing.some((m) => m !== 'end date'), p.name, `${l.lender}: no ${missing.join(' or ')}.`, go('loans'));
      if (/fix/i.test(l.rate_type || '') && !l.fixed_until) add(false, p.name, `${l.lender}: no date for the end of the fixed rate.`, go('loans'));
    }
    if (row.rent && row.debt && cover && stress) {
      const got = Math.round(((row.rent * 12) / ((row.debt * stress) / 100)) * 100);
      if (got < cover) add(false, p.name, `Rent covers ${got}% of the interest at ${stress}%. Your lender test is ${cover}%.`, go('loans'));
    }
    const policies = d.policies.filter((i) => i.property_id === p.id || !i.property_id);
    if (!policies.length) add(true, p.name, 'No insurance recorded.', go('insurance'));
    else if (policies.every((i) => i.renews_on && i.renews_on < on)) add(true, p.name, `Insurance ran out ${ukDate(policies[0].renews_on)}.`, go('insurance'));
    if (d.tenancies.some((t) => t.property_id === p.id && num(t.deposit) > 0 && !t.deposit_protected_on)) add(false, p.name, 'The deposit has no protection date.', go('tenancy'));
  }
  return gaps.sort((a, b) => b.must - a.must);
}

/** The whole pack for one owner. With a property, the documents are for that property; the schedule stays complete. */
export async function buildPack(db, { entityId, propertyId = null, on = today() }) {
  const d = await load(db, entityId, on);
  const property = propertyId ? d.properties.find((p) => p.id === propertyId) : null;
  if (propertyId && !property) throw notFound('This owner does not own that property.');
  const figures = await lenderPack(db, { at: on, entityIds: [entityId] });
  const sheet = figures.entities[0];
  if (!sheet) throw badRequest('This owner is archived.');
  const filesOn = (places) => d.files.filter((f) => places.some(([type, id]) => f.record_type === type && f.record_id === id));
  const show = (item) => (f) => ({ ...(item.period ? { periods: periodsOf(f, item.period) } : {}), id: f.id, filename: f.filename, size: f.size, added: f.created_at, how: f.how, googleOnly: googleOnly(f) });
  const documents = requests(d, property ? [property] : d.properties, on).map(({ item, who, note, href, own, loose, problem }) => {
    const mine = filesOn(own);
    const others = filesOn(loose);
    const need = Math.max(1, num(item.count));
    const wanted = item.period === 'month' ? wantedMonths(need, on) : [];
    const files = pickFiles(item, mine, others, wanted);
    const got = coverage({ period: item.period, need, wanted }, files.map(show(item)));
    const old = num(item.months) && item.period !== 'month' ? files.filter((f) => new Date(f.created_at) < new Date(`${addMonths(on, -num(item.months))}T00:00:00Z`)) : [];
    const [type, id] = own[0] || loose[0];
    return {
      key: `${item.key}:${type}:${id}${own.length ? '' : ':any'}`, item: item.key, label: item.label, who, note: note || null, href, need,
      ...(item.period ? { period: item.period, wanted, choices: periodChoices(item.period, on) } : {}),
      files: files.map(show(item)), others: [...mine, ...others].filter((f) => !files.some((x) => x.id === f.id)).map(show(item)),
      upload: { type, id, tag: TAG + item.key },
      missing: Math.max(0, need - got.have),
      problem: problem || (old.length ? `Added more than ${item.months} months ago: check it is recent enough` : null),
    };
  });
  const loan = property ? d.loans.filter((l) => l.property_id === property.id && l.fixed_until).sort((a, b) => a.fixed_until.localeCompare(b.fixed_until))[0] : null;
  return {
    at: on, entity: { id: d.entity.id, name: d.entity.name, kind: d.entity.kind },
    property: property && { id: property.id, name: property.name, fix: loan ? { lender: loan.lender, until: loan.fixed_until, erc: loan.erc || null } : null },
    properties: d.properties.map((p) => ({ id: p.id, name: p.name })),
    figures, documents, gaps: figureGaps(d, sheet, on),
  };
}

/** Plain words for every document still to find: used by the gap list and by Ask. */
export const documentGaps = (pack, sent = null) => pack.documents.flatMap((x) => {
  const { have, missing } = coverage(x, x.files.filter((f) => !f.googleOnly && (!sent || sent.has(f.id))));
  const wants = missing.length ? `, needs ${missing.map(periodName).reverse().join(', ')}` : x.period === 'tax_year' ? ' tax years' : '';
  const name = `${x.label}${x.note ? ` (${x.note})` : ''}`;
  const lines = [];
  if (have < x.need) lines.push({ who: x.who, text: x.need > 1 ? `${name}: ${have} of ${x.need}${wants}` : `${name}: missing`, href: x.href });
  if (have && x.problem) lines.push({ who: x.who, text: `${name}: ${x.problem.charAt(0).toLowerCase()}${x.problem.slice(1)}`, href: x.href });
  return lines;
});

function gapText(pack, sent) {
  const bullet = (g) => `- ${g.who}: ${g.text}`;
  const block = (title, rows) => (rows.length ? [title, ...rows.map(bullet), ''] : []);
  const docs = documentGaps(pack, sent);
  const lines = [`Still to sort: ${pack.entity.name}, ${ukDate(pack.at)}`, 'For you only. Delete this file before you send the pack.', '',
    ...block('Figures to put right', pack.gaps.filter((g) => g.must)), ...block('Figures to check', pack.gaps.filter((g) => !g.must)), ...block('Documents to find', docs)];
  if (!pack.gaps.length && !docs.length) lines.push('Nothing. The pack is complete.');
  return `${lines.join('\r\n')}\r\n`;
}

const safe = (s) => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120) || 'File';

/** One zip: the schedule as a PDF and a spreadsheet, the chosen documents in folders, and the gap list. */
export async function downloadPack(db, storage, { entityId, propertyId = null, on = today(), files, actor }) {
  const pack = await buildPack(db, { entityId, propertyId, on });
  const wanted = new Set(files);
  const out = [];
  const sent = new Set();
  const failed = [];
  let bytes = 0;
  const names = new Set();
  const offered = pack.documents.flatMap((x) => x.files.map((f) => ({ ...f, x })));
  if ([...wanted].some((id) => !offered.some((f) => f.id === id))) throw badRequest('The files have changed. Reload the page and try again.');
  for (const f of offered) {
    if (!wanted.has(f.id) || sent.has(f.id)) continue;
    if (f.googleOnly) throw badRequest(`${f.filename} is a Google file. Save it as a PDF and upload that.`);
    if ((bytes += num(f.size)) > MAX_BYTES) throw badRequest('These files are over 300 MB together. Leave some out.');
    const row = (await db.query('SELECT * FROM attachments WHERE id = $1', [f.id])).rows[0];
    let data;
    try { data = await readFile(await storage.localFile(row)); } catch { failed.push(f.filename); continue; }
    const covers = f.periods?.length ? ` ${f.periods.map((p) => periodName(p).replace('/', '-')).join(', ')}` : '';
    const base = `Documents/${safe(f.x.who)}/${safe(f.x.label + covers)} - ${safe(f.filename)}`;
    let name = base;
    for (let n = 2; names.has(name.toLowerCase()); n++) name = base.replace(/(\.[^./]+)?$/, ` (${n})$1`);
    names.add(name.toLowerCase());
    out.push({ name, data });
    sent.add(f.id);
  }
  // Never hand over a pack that quietly lacks something that was ticked.
  if (failed.length) throw new HttpError(409, `Could not read ${failed.join(', ')}. Untick ${failed.length > 1 ? 'them' : 'it'} or upload again.`);
  const list = out.map((f) => f.name.replace(/^Documents\//, '').replace('/', ': '));
  const data = zip([
    { name: 'Portfolio schedule.pdf', data: await packPdf(pack.figures, list) },
    { name: 'Portfolio schedule.csv', data: packCsv(pack.figures) },
    ...out,
    { name: 'FOR YOU ONLY - still to sort.txt', data: gapText(pack, sent) },
  ]);
  await audit(db, { actor, action: 'download', recordType: 'entity', recordId: entityId, after: { what: 'Lender pack', at: on, property_id: propertyId, files: list } });
  return { data, name: `Lender pack - ${safe(pack.entity.name)} - ${on}.zip` };
}

/**
 * Remember that a file answers a request (or no longer does), as a tag on the file. `periods` are the
 * months or tax years it covers, and replace the ones it had.
 */
export async function markFile(db, { entityId, propertyId = null, key, fileId, remove = false, periods = null, actor }) {
  const pack = await buildPack(db, { entityId, propertyId });
  const x = pack.documents.find((d) => d.key === key);
  if (periods && (!x?.period || remove)) throw badRequest('This document is not kept by month or tax year.');
  if (periods?.some((p) => !isPeriod(x.period, p))) throw badRequest(x.period === 'month' ? 'Choose months, such as 2026-11.' : 'Choose tax years, such as 2026/27.');
  const from = periods ? [...x.files, ...x.others] : remove ? x?.files : x?.others;
  if (!from?.some((f) => f.id === fileId)) throw notFound('That file was not found here.');
  const before = (await db.query('SELECT id, record_type, record_id, tags FROM attachments WHERE id = $1', [fileId])).rows[0];
  const kept = periods ? before.tags.filter((t) => !t.startsWith(PERIOD) || !isPeriod(x.period, t.slice(PERIOD.length))) : before.tags;
  const tags = remove ? kept.filter((t) => t !== x.upload.tag) : [...new Set([...kept, x.upload.tag, ...(periods || []).map((p) => PERIOD + p)])];
  await db.query('UPDATE attachments SET tags = $2 WHERE id = $1', [fileId, tags]);
  await audit(db, { actor, action: 'update', recordType: 'attachment', recordId: fileId, before, after: { ...before, tags } });
  return { id: fileId, tags };
}
