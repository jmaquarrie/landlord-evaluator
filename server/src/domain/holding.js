// One property's money, and what it turns into over some years. Everything that compares keeping,
// selling, refinancing or raising the rent uses this one sum, so the answers can't disagree.
// Not tax advice: reliefs other than for living there, losses and the tax on taking cash out of a company are left out.
import { personalGainsTax } from '../../../src/lib/finance/capitalGains.js';
import { addMonths } from '../../../src/lib/rentalLaw.js';
import { corporationTax, personalPropertyTax } from '../../../src/lib/finance/tax.js';
import { licenceCost } from '../../../src/lib/areaRules.js';
import { certificateCounts } from './certificates.js';
import { booksWhere } from './ledgerPolicy.js';
import { lookThrough } from './ownership.js';
import { netWorth } from './networth.js';
import { liveOn, monthlyRent } from './tenancies.js';

const round = (n) => Math.round(n);
const num = (v) => Number(v) || 0;
const days = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
const shift = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const clamp = (n) => Math.min(1, Math.max(0, n));
const FEES = 'Letting agent fees';

/** Is this cost the business's own (software, looking for the next one), whatever property FreeAgent has it under? */
export function isCompanyCost(line, rules = {}) {
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const text = String(line.description || '').toLowerCase();
  return (rules.categories || []).some((c) => same(c, line.category)) || (rules.words || []).some((w) => w && text.includes(String(w).toLowerCase()));
}

/** The agent's fee as a share of rent, read from two or more equal payments that are a little under the rent. */
export function feeFromRent(lines, monthRent) {
  if (!monthRent) return null;
  const got = lines.map((l) => num(l.amount)).filter((n) => n >= monthRent * 0.7 && n < monthRent * 0.995);
  const usual = got.find((n) => got.filter((m) => Math.abs(m - n) < 1).length >= 2);
  return usual ? Math.round((1 - usual / monthRent) * 1000) / 1000 : null;
}

/**
 * A year of running costs, without the mortgage. From the books (FreeAgent, or posted statements
 * for an owner not connected to it) when they cover enough months, otherwise from your settings.
 */
export async function runningCosts(db, prop, { on, settings, yearRent, insurance = 0 }) {
  const cash = settings.cashflow || {};
  const upkeep = num(cash.maintenancePercentOfRent) / 100;
  // Only in the estimate: once the books are used, the fee is in them on the day it was paid.
  const licences = (await db.query(`SELECT c.* FROM compliance_items c WHERE c.property_id = $1 AND c.area_id IS NOT NULL AND ${certificateCounts('c')}`, [prop.id])).rows;
  const licence = licences.reduce((t, c) => t + (licenceCost(c, settings.area_rules, on)?.perYear || 0), 0);
  const flat = num(cash.compliancePerPropertyGbp) + insurance + licence;
  // Works before the first letting are part of what it cost, and the company's own costs aren't this property's.
  const letFrom = (await db.query('SELECT min(start_on)::text AS d FROM tenancies WHERE property_id = $1 AND start_on >= $2', [prop.id, prop.acquired_on || '1900-01-01'])).rows[0].d;
  const all = (await db.query(
    `SELECT l.id, l.date::text AS date, l.amount, l.category, l.description, l.source FROM ledger_lines l
      WHERE l.property_id = $1 AND l.date > $2 AND l.date <= $3 AND l.capital_or_revenue IS DISTINCT FROM 'capital' AND ${booksWhere('l')}`,
    [prop.id, shift(on, -365), on])).rows;
  const earning = [letFrom, ...all.filter((l) => num(l.amount) > 0).map((l) => l.date)].filter(Boolean).sort()[0];
  const lines = all.filter((l) => num(l.amount) > 0 || ((!letFrom || l.date >= earning) && !isCompanyCost(l, settings.company_costs)));
  const seen = prop.letting_agent_id ? feeFromRent(lines, yearRent / 12) : null;
  const fee = seen ?? num(settings.letting_agent_fee?.percentOfRent) * (cash.agentFeeVat ? 1.2 : 1) / 100;
  const estimate = { basis: 'estimate', feeSeen: seen, total: yearRent * (fee + upkeep) + flat, perRent: fee + upkeep, flat, months: 0, categories: [], biggest: null };
  const months = new Set(lines.map((l) => l.date.slice(0, 7))).size;
  const finance = settings.pnl?.financeCategories || ['Mortgage interest'];
  // FreeAgent has its own category names. The mortgage is worked out separately, whatever it is
  // called, and a category that brings in more than it costs is income, not a cost.
  const net = {};
  for (const l of lines) net[l.category] = (net[l.category] || 0) + num(l.amount);
  const tenantPaysCouncilTax = !['hmo', 'sa'].includes(String(prop.strategy || '').toLowerCase());
  const spend = lines.filter((l) => !finance.includes(l.category) && !/mortgage|loan|\binterest\b/i.test(l.category || '') && !(tenantPaysCouncilTax && /council\s*tax/i.test(l.category || '')) && net[l.category] < 0);
  // Twelve months can touch thirteen calendar months; anything near a year counts as the year.
  if (months < Math.max(1, num(settings.property_advice?.minMonthsOfBooks) || 6) || !spend.some((l) => num(l.amount) < 0)) return { ...estimate, months };
  const scale = months >= 11 ? 1 : 12 / months;
  const by = {};
  for (const l of spend) by[l.category] = (by[l.category] || 0) - num(l.amount); // refunds come off
  const categories = Object.entries(by).map(([category, amount]) => ({ category, amount: round(amount * scale) })).filter((c) => c.amount);
  // An agent who pays you the rent after their fee leaves no fee in the books.
  const added = [];
  if (prop.letting_agent_id && !by[FEES]) added.push({ category: FEES, amount: round(yearRent * fee), estimated: !seen });
  if (insurance && !by.Insurance) added.push({ category: 'Insurance', amount: round(insurance), estimated: true });
  categories.push(...added);
  const biggest = spend.filter((l) => num(l.amount) < 0 && !['Insurance', FEES].includes(l.category)).sort((a, b) => num(a.amount) - num(b.amount))[0];
  return {
    basis: 'books', months: Math.min(12, months), scaled: scale !== 1, from: shift(on, -364),
    source: lines.some((l) => l.source === 'freeagent') ? 'FreeAgent' : 'agent statements',
    total: Math.max(0, categories.reduce((t, c) => t + c.amount, 0)), perRent: prop.letting_agent_id || by[FEES] ? fee : 0, flat: 0,
    categories: categories.sort((a, b) => b.amount - a.amount), received: round(Object.values(net).filter((n) => n > 0).reduce((t, n) => t + n, 0)),
    biggest: biggest ? { amount: round(-num(biggest.amount) * scale), description: biggest.description || biggest.category, date: biggest.date } : null,
  };
}

export const RENT_INPUT = 'the rent (add the tenancy)';

/** Everything the sum needs, or what is missing. `nw` saves working net worth out for each property. */
export async function loadHolding(db, propertyId, { on, settings, nw = null }) {
  const prop = (await db.query('SELECT * FROM properties WHERE id = $1', [propertyId])).rows[0];
  if (!prop) return null;
  const entity = (await db.query('SELECT * FROM entities WHERE id = $1', [prop.entity_id])).rows[0];
  const worth = nw || await netWorth(db, { at: on, entityIds: [prop.entity_id] });
  const p = worth.entities.find((e) => e.entity_id === prop.entity_id)?.properties.find((x) => x.property_id === propertyId);
  const tenancies = liveOn((await db.query("SELECT * FROM tenancies WHERE property_id = $1 AND status <> 'ended'", [propertyId])).rows, on);
  const rent0 = tenancies.reduce((t, x) => t + (monthlyRent(x) || 0), 0) * 12;
  const missing = [];
  if (!p || p.value == null) missing.push('a value (add a valuation or the purchase price)');
  if (p && p.baseCost == null) missing.push('the purchase price (for the gain)');
  if (!rent0) missing.push(RENT_INPUT);
  const loans = (await db.query('SELECT * FROM loans WHERE property_id = $1', [propertyId])).rows;
  const insurance = (await db.query('SELECT premium FROM insurance_policies WHERE property_id = $1', [propertyId])).rows.reduce((t, i) => t + num(i.premium), 0);
  const shares = (await db.query('SELECT * FROM entity_shares WHERE entity_id = $1', [entity.id])).rows;
  const people = new Map((await db.query('SELECT id, name, other_income FROM people')).rows.map((x) => [x.id, x]));
  const owners = lookThrough(shares, on).map((o) => ({ person_id: o.person_id, share: o.share, name: people.get(o.person_id)?.name, otherIncome: num(people.get(o.person_id)?.other_income), incomeKnown: people.get(o.person_id)?.other_income != null }));
  return {
    on, prop, entity, tenancies, missing, rent0, loans, insurance,
    company: ['ltd_company', 'llp'].includes(entity.kind),
    owners: owners.length ? owners : [{ person_id: null, share: 1, name: 'Owner', otherIncome: 0, incomeKnown: false }],
    value: p?.value ?? null, valuedOn: p?.valuedOn || null, valueSource: p?.valueSource || null, baseCost: p?.baseCost ?? null, residence: p?.residence || null, debt: p?.debt || 0,
    erc: round(loans.filter((l) => l.fixed_until && l.fixed_until > on && l.erc)
      .reduce((t, l) => t + num(l.balance) * num(String(l.erc).match(/(\d+(?:\.\d+)?)\s*%/)?.[1]) / 100, 0)),
    costs: rent0 ? await runningCosts(db, prop, { on, settings, yearRent: rent0, insurance }) : null,
  };
}

/** Interest in year `y` (from 1), moving to the lender's rate after the fix, or to `newRate`, from the day it ends. */
export function yearInterest(loans, on, y = 1, newRate = null) {
  return loans.reduce((t, l) => {
    const ended = l.fixed_until ? clamp(1 - (days(on, l.fixed_until) - (y - 1) * 365) / 365) : 1;
    const later = newRate ?? num(l.revert_rate ?? l.rate);
    return t + num(l.balance) * ((1 - ended) * num(l.rate) + ended * later) / 100;
  }, 0);
}

/**
 * Sell now, or keep for some years and then sell, both after tax. `change` tries something:
 *   newRate      % paid once any fixed rate has ended, instead of the lender's rate after it
 *   switchCost   one-off cost of that new deal
 *   rentUp       { yearly, from }  extra rent a year from a date
 *   costsLess    running costs a year to leave out
 */
export function project(h, cfg, change = {}) {
  const pct = (k) => num(cfg[k]) / 100;
  // Living there earlier exempts a smaller share of the gain the longer it is kept and let.
  const gainTax = (gain, soldOn) => {
    if (h.company) return { tax: gain > 0 ? corporationTax(gain) : 0, exempt: 0 };
    const { tax, exempt } = personalGainsTax(gain, h.owners, cfg, h.residence, soldOn);
    return { tax: round(tax), exempt: round(exempt) };
  };
  const sellCost = pct('sellingCostPercent');
  const years = Math.max(1, Math.min(30, Math.round(num(cfg.years) || 10)));
  const alt = pct('alternativeReturnPercent');

  const saleNow = h.value * (1 - sellCost);
  const { tax: taxNow, exempt: exemptNow } = gainTax(saleNow - h.baseCost, h.on);
  const cashNow = round(saleNow - h.debt - taxNow - h.erc);

  // The part of year `y` (from 1) that falls after `date`.
  const after = (date, y) => (date ? clamp(1 - (days(h.on, date) - (y - 1) * 365) / 365) : 1);
  const interestIn = (y) => yearInterest(h.loans, h.on, y, change.newRate);
  const rows = [];
  let pot = -(change.switchCost || 0);
  for (let y = 1; y <= years; y++) {
    const growth = (1 + pct('rentGrowthPercent')) ** (y - 1);
    const usual = h.rent0 * growth;
    const rent = usual + (change.rentUp ? change.rentUp.yearly * growth * after(change.rentUp.from, y) : 0);
    const c = h.costs;
    const costs = c.basis === 'books' ? Math.max(0, c.total - (change.costsLess || 0)) * growth + (rent - usual) * c.perRent : rent * c.perRent + c.flat;
    const interest = interestIn(y);
    const before = rent - costs;
    const rates = { propertyRates2027: shift(h.on, (y - 1) * 365 + 182) >= '2027-04-06' };
    const tax = h.company ? corporationTax(before - interest)
      : h.owners.reduce((t, o) => t + personalPropertyTax({ otherIncome: o.otherIncome, profitBeforeFinance: before * o.share, financeCosts: interest * o.share, ...rates }), 0);
    const net = before - interest - tax;
    pot = pot * (1 + alt) + net;
    rows.push({ year: y, rent: round(rent), costs: round(costs), interest: round(interest), tax: round(tax), net: round(net), value: round(h.value * (1 + pct('houseGrowthPercent')) ** y) });
  }
  const last = rows.at(-1).value;
  const saleLater = last * (1 - sellCost);
  const { tax: taxLater, exempt: exemptLater } = gainTax(saleLater - h.baseCost, addMonths(h.on, years * 12));
  return {
    years,
    now: { value: h.value, baseCost: h.baseCost, debt: h.debt, sellingCosts: round(h.value * sellCost), gain: round(saleNow - h.baseCost), exempt: exemptNow, tax: taxNow, erc: h.erc, cash: cashNow, grownTo: round(cashNow * (1 + alt) ** years) },
    hold: { rows, endValue: last, sellingCosts: round(last * sellCost), gain: round(saleLater - h.baseCost), exempt: exemptLater, tax: taxLater, cashflowPot: round(pot), total: round(saleLater - h.debt - taxLater + pot) },
  };
}
