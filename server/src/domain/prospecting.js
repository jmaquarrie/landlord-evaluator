// Morning digest (new and reduced listings scored against the buy box), contact follow-ups,
// and "which entity should buy" for a deal. Uses the browser app's deal maths in src/lib.
import { analyseDeal } from '../../../src/lib/analyse.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions } from '../../../src/lib/defaults.js';
import { postcodeSector } from '../../../src/lib/evidence.js';
import { SIGNAL_MAP } from '../../../src/lib/signals.js';
import { latestSettings } from './settings.js';
import { incomeTaxSplit, lookThrough } from './ownership.js';
import { forBuyer } from '../../../src/lib/investor.js';
import { rentEstimate } from './listings.js';
import { capitalPlan } from './lending.js';
import { badRequest } from './errors.js';
import { today } from './ids.js';

const round = (n) => Math.round(n);

async function dealWorkspace(db) {
  const kv = Object.fromEntries((await db.query("SELECT key, value FROM app_state WHERE key IN ('assumptions', 'buyBox')")).rows.map((r) => [r.key, r.value]));
  return { A: mergeAssumptions(DEFAULT_ASSUMPTIONS, kv.assumptions || {}), buyBox: { ...DEFAULT_BUY_BOX, ...(kv.buyBox || {}) } };
}

/**
 * Quick screen of a listing against the buy box, 0-100. With ARV, rent and works filled in the
 * full BRR score is used instead. Every point is explained in `reasons`.
 */
export function screenDeal(deal, { A, buyBox, rentEst = null, longListedDays = 90, on = today() }) {
  const price = Number(deal.askingPrice) || Number(deal.purchasePrice) || 0;
  const reasons = [];
  if (deal.research && analyseDeal(deal, A, buyBox).needsAppraisal) {
    return { score: null, mode: 'incomplete', price: price || null, rent: Number(deal.rent) || null,
      grossYield: null, reasons: [{ ok: null, text: 'Needs appraisal' }], passes: false };
  }
  if (Number(deal.arv) > 0 && Number(deal.rent) > 0) {
    const a = analyseDeal(deal, A, buyBox);
    for (const c of a.checks) reasons.push({ ok: c.pass, text: c.label });
    return { score: a.score, mode: 'full', price, rent: Number(deal.rent), grossYield: Math.round(a.grossYield * 1000) / 10, reasons, passes: a.passes };
  }
  let score = 50;
  const rent = Number(deal.rent) || rentEst?.median || null;
  if (price) {
    const ok = price <= buyBox.maxPrice;
    score += ok ? 15 : -25;
    reasons.push({ ok, text: `£${price.toLocaleString('en-GB')} ${ok ? 'within' : 'over'} max price` });
  } else reasons.push({ ok: null, text: 'No price' });
  if (buyBox.areas?.length) {
    const sector = postcodeSector(deal.postcode);
    const ok = !!sector && buyBox.areas.includes(sector);
    score += ok ? 10 : -20;
    reasons.push({ ok, text: sector ? `${sector} ${ok ? 'is' : 'is not'} in your areas` : 'No postcode' });
  }
  let grossYield = null;
  if (rent && price) {
    grossYield = (rent * 12) / price;
    const ok = grossYield >= buyBox.minYield;
    score += ok ? 20 : grossYield >= buyBox.minYield * 0.85 ? 0 : -15;
    reasons.push({ ok, text: `${(grossYield * 100).toFixed(1)}% gross yield at £${rent} pcm${deal.rent ? '' : ` (median of ${rentEst.count} local rents)`}` });
    grossYield = Math.round(grossYield * 1000) / 10;
  } else reasons.push({ ok: null, text: 'No rent estimate yet: add to-let alerts for this area' });
  const days = deal.listedOn ? Math.round((Date.parse(on) - Date.parse(deal.listedOn)) / 86400000) : 0;
  const signals = new Set(deal.signals || []);
  if (days >= longListedDays) signals.add('long-listed');
  let bonus = 0;
  for (const s of signals) {
    const def = SIGNAL_MAP[s];
    if (!def) continue;
    if (def.tone === 'danger') { score -= 10; reasons.push({ ok: false, text: def.label }); } else if (bonus < 15) { bonus += 5; score += 5; reasons.push({ ok: true, text: def.label }); }
  }
  return { score: Math.max(0, Math.min(100, score)), mode: 'quick', price, rent, grossYield, reasons, signals: [...signals] };
}

/** New and reduced listings since `since` (default: the last N hours from setting `digest`). */
export async function digest(db, { since = null, all = false } = {}) {
  const settings = await latestSettings(db);
  const cfg = settings.digest || {};
  const intake = settings.listing_intake || {};
  const from = since || new Date(Date.now() - (Number(cfg.hours) || 24) * 3600000).toISOString();
  const { A, buyBox } = await dealWorkspace(db);
  const rows = (await db.query(
    "SELECT id, stage, data, created_at, updated_at FROM deals WHERE (created_at >= $1 OR updated_at >= $1) AND stage <> 'Dropped' ORDER BY created_at DESC LIMIT 500",
    [from],
  )).rows;
  const items = [];
  const rentCache = new Map();
  for (const r of rows) {
    const d = { ...r.data, id: r.id, stage: r.stage };
    const isNew = new Date(r.created_at) >= new Date(from);
    const lastChange = (d.priceHistory || []).at(-1);
    const reduced = !isNew && lastChange && lastChange.price < lastChange.was && `${lastChange.on}T23:59:59Z` >= from.slice(0, 10);
    if (!isNew && !reduced) continue;
    const key = `${postcodeSector(d.postcode)}|${d.beds}`;
    if (!rentCache.has(key)) rentCache.set(key, await rentEstimate(db, { postcode: d.postcode, beds: d.beds }, intake));
    const s = screenDeal(d, { A, buyBox, rentEst: rentCache.get(key), longListedDays: Number(intake.longListedDays) || 90 });
    items.push({ id: d.id, address: d.address, postcode: d.postcode, beds: d.beds, url: d.url || null, source: d.source || null, stage: d.stage, why: isNew ? 'new' : 'reduced', was: reduced ? lastChange.was : null, ...s });
  }
  items.sort((a, b) => b.score - a.score);
  const minScore = Number(cfg.minScore) || 0;
  const shown = (all ? items : items.filter((i) => i.score >= minScore)).slice(0, Number(cfg.maxItems) || 25);
  return { since: from, total: items.length, hidden: items.length - shown.length, minScore, items: shown };
}

/** Plain-text digest for an email or a phone notification (n8n sends it). */
export function digestText(d, baseUrl = '') {
  if (!d.items.length) return `No new listings over a score of ${d.minScore} since ${d.since.slice(0, 16).replace('T', ' ')}.`;
  const lines = d.items.map((i) => `${i.score ?? 'Needs appraisal'}  ${i.why === 'reduced' ? `REDUCED from £${i.was?.toLocaleString('en-GB')} ` : ''}${i.price ? '£' + i.price.toLocaleString('en-GB') : 'Price unknown'}  ${i.address}${i.postcode && !String(i.address).includes(i.postcode) ? `, ${i.postcode}` : ''}${i.grossYield ? `  ${i.grossYield}%` : ''}\n    ${baseUrl}#/deal/${i.id}${i.url ? `  ${i.url}` : ''}`);
  return `${d.items.length} listing${d.items.length === 1 ? '' : 's'} worth a look${d.hidden ? ` (${d.hidden} below ${d.minScore} hidden)` : ''}:\n\n${lines.join('\n')}`;
}

/** Contacts due a follow-up: set date, else last activity + days (contact's own, else its kind's cadence). */
export async function followUps(db, { on = today(), withinDays = 7 } = {}) {
  const cadences = (await latestSettings(db)).follow_up_cadences || {};
  const rows = (await db.query(
    `SELECT c.id, c.name, c.company, c.kind, c.core_team, c.follow_up_days, c.next_follow_up_on,
            (SELECT max(happened_at) FROM contact_activities a WHERE a.contact_id = c.id) AS last_at
       FROM contacts c WHERE c.deleted_at IS NULL`,
  )).rows;
  const out = [];
  const horizon = new Date(Date.parse(on) + withinDays * 86400000).toISOString().slice(0, 10);
  for (const c of rows) {
    const every = c.follow_up_days ?? cadences[c.kind] ?? null;
    let due = c.next_follow_up_on || null;
    const last = c.last_at ? new Date(c.last_at).toISOString().slice(0, 10) : null;
    if (!due && every && last) due = new Date(Date.parse(last) + every * 86400000).toISOString().slice(0, 10);
    if (!due || due > horizon) continue;
    out.push({ contact_id: c.id, name: c.name, company: c.company, kind: c.kind, core_team: c.core_team, due, lastContact: last, every, overdue: due < on });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

const COMPANY_KINDS = ['ltd_company'];

/**
 * Runs the deal for each owning entity: company or personal tax, each owner's other income and
 * share, stamp duty, money left in, first-year cash after tax, and cash the entity has free.
 */
export async function whichEntity(db, deal, { on = today() } = {}) {
  const { A, buyBox } = await dealWorkspace(db);
  if (deal.research && analyseDeal(deal, A, buyBox).needsAppraisal) throw badRequest('Complete the deal appraisal before comparing buyers.');
  const entities = (await db.query("SELECT * FROM entities WHERE archived_at IS NULL AND kind IN ('sole', 'joint', 'ltd_company', 'llp', 'partnership') ORDER BY name")).rows;
  const shares = (await db.query('SELECT * FROM entity_shares')).rows;
  const people = new Map((await db.query('SELECT id, name, other_income FROM people')).rows.map((p) => [p.id, p]));
  let plan = null;
  try { plan = await capitalPlan(db, { at: on }); } catch { plan = null; }
  const rows = entities.map((e) => {
    const company = COMPANY_KINDS.includes(e.kind);
    const holding = shares.filter((s) => s.entity_id === e.id);
    const owners = company ? lookThrough(holding, on) : incomeTaxSplit(e, holding, on);
    const income = owners.map((o) => ({ name: people.get(o.person_id)?.name || 'Owner', income: Number(people.get(o.person_id)?.other_income) || 0, share: o.share }));
    const missingIncome = !company && owners.some((o) => people.get(o.person_id)?.other_income == null);
    const a = analyseDeal(forBuyer(deal, { type: company ? 'company' : 'individual', owners: company ? [] : income }), A, buyBox);
    const free = plan?.entities.find((x) => x.entity_id === e.id);
    return {
      entity_id: e.id, name: e.name, kind: e.kind, color: e.color, company,
      owners: income.map((o) => ({ name: o.name, share: o.share })),
      stampDuty: round(a.brr.stampDuty), cashIn: round(a.brr.cashIn), moneyLeftIn: round(a.brr.moneyLeftIn),
      yearOneTax: round(a.y1.tax), yearOneNet: round(a.y1.net), monthlyNet: round(a.monthly), score: a.score,
      tenYearWealth: round(a.vsIndex10), cashAvailable: free?.availableToday ?? null,
      committed: free?.committed ?? null, possibleRelease: free?.release ?? null,
      notes: [
        ...(missingIncome ? ['Other income not recorded for an owner: taxed as if none (add it on the person)'] : []),
        ...(company ? ['Profit stays in the company; tax on taking it out (dividends) is not included'] : []),
        ...(!company && !income.length ? ['No active shares. The estimate uses the deal’s owner assumptions.'] : []),
        ...(free?.cashMissing || []), ...(free?.incomplete || []).map(name => 'Check costs for ' + name),
        ...(free?.availableToday != null && free.availableToday < a.brr.cashIn ? [`About £${round(a.brr.cashIn-free.availableToday).toLocaleString('en-GB')} short after reserves and commitments.`] : []),
      ],
    };
  });
  const best = rows.length ? rows.reduce((b, r) => (r.yearOneNet > b.yearOneNet ? r : b)) : null;
  return { deal_id: deal.id, entities: rows, bestOnCashflow: best?.entity_id || null };
}
