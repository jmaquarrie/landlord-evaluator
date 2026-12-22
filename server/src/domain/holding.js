// One property's money, and what it turns into over some years. Everything that compares keeping,
// selling, refinancing or raising the rent uses this one sum, so the answers can't disagree.
// Not tax advice: reliefs, losses and the tax on taking cash out of a company are left out.
import { corporationTax, personalPropertyTax } from '../../../src/lib/finance/tax.js';
import { booksWhere } from './freeagentMirror.js';
import { lookThrough } from './ownership.js';
import { netWorth } from './networth.js';
import { liveOn, monthlyRent } from './tenancies.js';

const round = (n) => Math.round(n);
const num = (v) => Number(v) || 0;
const days = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
const shift = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const clamp = (n) => Math.min(1, Math.max(0, n));
const FEES = 'Letting agent fees';

/**
 * A year of running costs, without the mortgage. From the books (FreeAgent, or posted statements
 * for an owner not connected to it) when they cover enough months, otherwise from your settings.
 */
export async function runningCosts(db, prop, { on, settings, yearRent, insurance = 0 }) {
  const cash = settings.cashflow || {};
  const fee = num(settings.letting_agent_fee?.percentOfRent) * (cash.agentFeeVat ? 1.2 : 1) / 100;
  const upkeep = num(cash.maintenancePercentOfRent) / 100;
  const flat = num(cash.compliancePerPropertyGbp) + insurance;
  const estimate = { basis: 'estimate', total: yearRent * (fee + upkeep) + flat, perRent: fee + upkeep, flat, months: 0, categories: [], biggest: null };
  const lines = (await db.query(
    `SELECT l.id, l.date::text AS date, l.amount, l.category, l.description, l.source FROM ledger_lines l
      WHERE l.property_id = $1 AND l.date > $2 AND l.date <= $3 AND l.capital_or_revenue IS DISTINCT FROM 'capital' AND ${booksWhere('l')}`,
    [prop.id, shift(on, -365), on])).rows;
  const months = new Set(lines.map((l) => l.date.slice(0, 7))).size;
  const finance = settings.pnl?.financeCategories || ['Mortgage interest'];
  // FreeAgent has its own category names. The mortgage is worked out separately, whatever it is
  // called, and a category that brings in more than it costs is income, not a cost.
  const net = {};
  for (const l of lines) net[l.category] = (net[l.category] || 0) + num(l.amount);
  const spend = lines.filter((l) => !finance.includes(l.category) && !/mortgage|loan|\binterest\b/i.test(l.category || '') && net[l.category] < 0);
  // Twelve months can touch thirteen calendar months; anything near a year counts as the year.
  if (months < Math.max(1, num(settings.property_advice?.minMonthsOfBooks) || 6) || !spend.some((l) => num(l.amount) < 0)) return { ...estimate, months };
  const scale = months >= 11 ? 1 : 12 / months;
  const by = {};
  for (const l of spend) by[l.category] = (by[l.category] || 0) - num(l.amount); // refunds come off
  const categories = Object.entries(by).map(([category, amount]) => ({ category, amount: round(amount * scale) })).filter((c) => c.amount);
  // An agent who pays you the rent after their fee leaves no fee in the books.
  const added = [];
  if (prop.letting_agent_id && !by[FEES]) added.push({ category: FEES, amount: round(yearRent * fee), estimated: true });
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
  if (!rent0) missing.push('the rent (add the tenancy)');
  const loans = (await db.query('SELECT * FROM loans WHERE property_id = $1', [propertyId])).rows;
  const insurance = (await db.query('SELECT premium FROM insurance_policies WHERE property_id = $1', [propertyId])).rows.reduce((t, i) => t + num(i.premium), 0);
  const shares = (await db.query('SELECT * FROM entity_shares WHERE entity_id = $1', [entity.id])).rows;
  const people = new Map((await db.query('SELECT id, name, other_income FROM people')).rows.map((x) => [x.id, x]));
  const owners = lookThrough(shares, on).map((o) => ({ share: o.share, name: people.get(o.person_id)?.name, otherIncome: num(people.get(o.person_id)?.other_income), incomeKnown: people.get(o.person_id)?.other_income != null }));
  return {
    on, prop, entity, tenancies, missing, rent0, loans, insurance,
    company: ['ltd_company', 'llp'].includes(entity.kind),
    owners: owners.length ? owners : [{ share: 1, name: 'Owner', otherIncome: 0, incomeKnown: false }],
    value: p?.value ?? null, valuedOn: p?.valuedOn || null, valueSource: p?.valueSource || null, baseCost: p?.baseCost ?? null, debt: p?.debt || 0,
    erc: round(loans.filter((l) => l.fixed_until && l.fixed_until > on && l.erc)
      .reduce((t, l) => t + num(l.balance) * num(String(l.erc).match(/(\d+(?:\.\d+)?)\s*%/)?.[1]) / 100, 0)),
    costs: rent0 ? await runningCosts(db, prop, { on, settings, yearRent: rent0, insurance }) : null,
  };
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
  const allowance = num(cfg.cgtAllowanceGbp);
  const gainTax = (gain) => {
    if (!(gain > 0)) return 0;
    if (h.company) return corporationTax(gain);
    return round(h.owners.reduce((t, o) => {
      const taxable = Math.max(0, gain * o.share - allowance);
      const atBasic = Math.min(taxable, Math.max(0, 50270 - o.otherIncome));
      return t + atBasic * pct('cgtBasicPercent') + (taxable - atBasic) * pct('cgtHigherPercent');
    }, 0));
  };
  const sellCost = pct('sellingCostPercent');
  const years = Math.max(1, Math.min(30, Math.round(num(cfg.years) || 10)));
  const alt = pct('alternativeReturnPercent');

  const saleNow = h.value * (1 - sellCost);
  const taxNow = gainTax(saleNow - h.baseCost);
  const cashNow = round(saleNow - h.debt - taxNow - h.erc);

  // The part of year `y` (from 1) that falls after `date`.
  const after = (date, y) => (date ? clamp(1 - (days(h.on, date) - (y - 1) * 365) / 365) : 1);
  const interestIn = (y) => h.loans.reduce((t, l) => {
    const ended = after(l.fixed_until, y);
    const later = change.newRate ?? num(l.revert_rate ?? l.rate);
    return t + num(l.balance) * ((1 - ended) * num(l.rate) + ended * later) / 100;
  }, 0);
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
  const taxLater = gainTax(saleLater - h.baseCost);
  return {
    years,
    now: { value: h.value, baseCost: h.baseCost, debt: h.debt, sellingCosts: round(h.value * sellCost), gain: round(saleNow - h.baseCost), tax: taxNow, erc: h.erc, cash: cashNow, grownTo: round(cashNow * (1 + alt) ** years) },
    hold: { rows, endValue: last, sellingCosts: round(last * sellCost), gain: round(saleLater - h.baseCost), tax: taxLater, cashflowPot: round(pot), total: round(saleLater - h.debt - taxLater + pot) },
  };
}
