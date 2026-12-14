// Goals and pace; sell vs hold per property.
import { corporationTax, personalPropertyTax } from '../../../src/lib/finance/tax.js';
import { lookThrough } from './ownership.js';
import { netWorth } from './networth.js';
import { lenderPack } from './lending.js';
import { latestSettings } from './settings.js';
import { liveOn, monthlyRent } from './tenancies.js';
import { today } from './ids.js';

const round = (n) => Math.round(n);
const round2 = (n) => Math.round(n * 100) / 100;
const days = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const DOWN = new Set(['debt', 'ltv']); // goals where lower is better

/** Current value of each goal metric, for the household or one entity. */
export async function metrics(db, { on = today(), entityId = null } = {}) {
  const ids = entityId ? [entityId] : null;
  const nw = await netWorth(db, { at: on, entityIds: ids });
  const pack = await lenderPack(db, { at: on, entityIds: ids });
  const sum = (k) => pack.entities.reduce((t, e) => t + (e.totals[k] || 0), 0);
  const value = nw.entities.reduce((t, e) => t + e.value, 0);
  const debt = nw.entities.reduce((t, e) => t + e.debt, 0);
  return {
    properties: nw.entities.reduce((t, e) => t + e.properties.length, 0),
    equity: round2(nw.entities.reduce((t, e) => t + e.equity, 0)),
    portfolio_value: round2(value),
    monthly_rent: round2(sum('rentMonthly')),
    monthly_cashflow: round2(sum('netMonthly')),
    debt: round2(debt),
    ltv: value ? Math.round((debt / value) * 1000) / 10 : 0,
    cash: round2(nw.entities.reduce((t, e) => t + e.cash, 0)),
  };
}

/** Progress and pace for each goal: where you should be today on a straight line, and when you'll get there. */
export async function goalProgress(db, { on = today() } = {}) {
  const goals = (await db.query('SELECT * FROM goals WHERE NOT archived ORDER BY target_on, label')).rows;
  const cache = new Map();
  const out = [];
  for (const g of goals) {
    const key = g.entity_id || 'household';
    if (!cache.has(key)) cache.set(key, await metrics(db, { on, entityId: g.entity_id }));
    const current = cache.get(key)[g.metric];
    const start = g.start_value != null ? Number(g.start_value) : current;
    const target = Number(g.target);
    const down = DOWN.has(g.metric);
    const total = days(g.start_on, g.target_on);
    const elapsed = Math.min(Math.max(days(g.start_on, on), 0), total);
    const expected = total > 0 ? start + ((target - start) * elapsed) / total : target;
    const span = target - start;
    const progress = span ? Math.max(0, Math.min(100, Math.round(((current - start) / span) * 100))) : (down ? current <= target : current >= target) ? 100 : 0;
    const done = down ? current <= target : current >= target;
    const onPace = done || (down ? current <= expected : current >= expected);
    // Projected date at the pace so far (only once some time has passed and things have moved).
    let projected = null;
    const moved = current - start;
    if (!done && elapsed >= 7 && moved && Math.sign(moved) === Math.sign(span)) {
      projected = addDays(g.start_on, Math.round((span / moved) * elapsed));
    }
    out.push({
      ...g, target, start_value: start, current, expected: round2(expected), progress, done, onPace,
      projected, daysLeft: Math.max(0, Math.round(days(on, g.target_on))),
    });
  }
  return out;
}

/**
 * Sell now vs hold for N more years, after tax. Not tax advice: reliefs (e.g. private residence,
 * incorporation), losses, and the tax on extracting company cash are left out.
 */
export async function sellVsHold(db, propertyId, { on = today(), overrides = {} } = {}) {
  const settings = await latestSettings(db, on);
  const cfg = { ...(settings.sell_vs_hold || {}), ...overrides };
  const cash = settings.cashflow || {};
  const agentFee = (Number(settings.letting_agent_fee?.percentOfRent) || 0) * (cash.agentFeeVat ? 1.2 : 1) / 100;
  const prop = (await db.query('SELECT * FROM properties WHERE id = $1', [propertyId])).rows[0];
  if (!prop) return null;
  const entity = (await db.query('SELECT * FROM entities WHERE id = $1', [prop.entity_id])).rows[0];
  const nw = await netWorth(db, { at: on, entityIds: [prop.entity_id] });
  const p = nw.entities[0]?.properties.find((x) => x.property_id === propertyId);
  const missing = [];
  if (!p || p.value == null) missing.push('a value (add a valuation or the purchase price)');
  if (p && p.baseCost == null) missing.push('the purchase price, for the gain');
  const tenancies = (await db.query("SELECT * FROM tenancies WHERE property_id = $1 AND status <> 'ended'", [propertyId])).rows;
  const rent0 = liveOn(tenancies, on).reduce((t, x) => t + (monthlyRent(x) || 0), 0) * 12;
  if (!rent0) missing.push('the rent (add the tenancy)');
  if (missing.length) return { property_id: propertyId, name: prop.name, missing };

  const loans = (await db.query('SELECT * FROM loans WHERE property_id = $1', [propertyId])).rows;
  const insurance = (await db.query('SELECT premium FROM insurance_policies WHERE property_id = $1', [propertyId])).rows.reduce((t, i) => t + (Number(i.premium) || 0), 0);
  const debt = p.debt;
  const rate = debt ? loans.reduce((t, l) => t + (Number(l.balance) || 0) * (Number(l.revert_rate ?? l.rate) || 0), 0) / debt / 100 : 0;
  const ercText = loans.filter((l) => l.fixed_until && l.fixed_until > on && l.erc).map((l) => ({ l, pct: Number(String(l.erc).match(/(\d+(?:\.\d+)?)\s*%/)?.[1]) || 0 }));
  const erc = round(ercText.reduce((t, x) => t + (Number(x.l.balance) || 0) * x.pct / 100, 0));
  const company = ['ltd_company', 'llp'].includes(entity.kind);
  const shares = (await db.query('SELECT * FROM entity_shares WHERE entity_id = $1', [entity.id])).rows;
  const people = new Map((await db.query('SELECT id, name, other_income FROM people')).rows.map((x) => [x.id, x]));
  const owners = lookThrough(shares, on).map((o) => ({ share: o.share, name: people.get(o.person_id)?.name, otherIncome: Number(people.get(o.person_id)?.other_income) || 0 }));
  const ownerList = owners.length ? owners : [{ share: 1, name: 'Owner', otherIncome: 0 }];

  const pct = (k) => (Number(cfg[k]) || 0) / 100;
  const allowance = Number(cfg.cgtAllowanceGbp) || 0;
  const basicBandTop = 50270;
  const gainTax = (gain) => {
    if (!(gain > 0)) return 0;
    if (company) return corporationTax(gain);
    return round(ownerList.reduce((t, o) => {
      const taxable = Math.max(0, gain * o.share - allowance);
      const basicLeft = Math.max(0, basicBandTop - o.otherIncome);
      const atBasic = Math.min(taxable, basicLeft);
      return t + atBasic * pct('cgtBasicPercent') + (taxable - atBasic) * pct('cgtHigherPercent');
    }, 0));
  };
  const sellCost = pct('sellingCostPercent');
  const years = Math.max(1, Math.min(30, Math.round(Number(cfg.years) || 10)));
  const alt = pct('alternativeReturnPercent');

  // Sell now.
  const saleNow = p.value * (1 - sellCost);
  const taxNow = gainTax(saleNow - p.baseCost);
  const cashNow = round(saleNow - debt - taxNow - erc);
  const sellTotal = round(cashNow * (1 + alt) ** years);

  // Hold: yearly cash after tax, invested at the same alternative return, then sell at the end.
  const rows = [];
  let pot = 0;
  for (let y = 1; y <= years; y++) {
    const rent = rent0 * (1 + pct('rentGrowthPercent')) ** (y - 1);
    const costs = rent * (agentFee + (Number(cash.maintenancePercentOfRent) || 0) / 100) + (Number(cash.compliancePerPropertyGbp) || 0) + insurance;
    const interest = debt * rate;
    const before = rent - costs;
    const tax = company ? corporationTax(before - interest) : ownerList.reduce((t, o) => t + personalPropertyTax({ otherIncome: o.otherIncome, profitBeforeFinance: before * o.share, financeCosts: interest * o.share }), 0);
    const net = before - interest - tax;
    pot = pot * (1 + alt) + net;
    rows.push({ year: y, rent: round(rent), costs: round(costs), interest: round(interest), tax: round(tax), net: round(net), value: round(p.value * (1 + pct('houseGrowthPercent')) ** y) });
  }
  const saleLater = rows.at(-1).value * (1 - sellCost);
  const taxLater = gainTax(saleLater - p.baseCost);
  const holdTotal = round(saleLater - debt - taxLater + pot);
  return {
    property_id: propertyId, name: prop.name, entity: entity.name, company, years, cfg,
    now: { value: p.value, baseCost: p.baseCost, debt, sellingCosts: round(p.value * sellCost), gain: round(saleNow - p.baseCost), tax: taxNow, erc, cash: cashNow, grownTo: sellTotal },
    hold: { rows, endValue: rows.at(-1).value, sellingCosts: round(rows.at(-1).value * sellCost), gain: round(saleLater - p.baseCost), tax: taxLater, cashflowPot: round(pot), total: holdTotal },
    better: holdTotal >= sellTotal ? 'hold' : 'sell', difference: Math.abs(holdTotal - sellTotal),
    notes: [
      company ? 'Company: gain taxed as profit at corporation tax; tax on taking the cash out of the company is not included.' : `Personal: capital gains at ${cfg.cgtBasicPercent}%/${cfg.cgtHigherPercent}% after a £${allowance} allowance each, using each owner's other income.`,
      `Money from selling, and the yearly cash from holding, both grow at ${cfg.alternativeReturnPercent}% a year (before any tax on that).`,
      'The mortgage is assumed interest only at today\'s balance and the rate after any fix.',
      ...(erc ? [`Selling now pays an early repayment charge of about £${erc.toLocaleString('en-GB')}.`] : []),
    ],
  };
}
