import { longUkDate as ukDate } from '../../../src/lib/ukDate.js';
// What to do with a property: keep it as it is, raise the rent, refinance, sell, or move it to a
// company. Fixed rules over your own figures pick one and say what would change the answer.
// No AI here: the assistant can read this out, but it can't change the sums.
import { localRent } from './agentWatch.js';
import { loadHolding, project, RENT_INPUT } from './holding.js';
import { today } from './ids.js';
import { incorporationCheck } from './incorporation.js';
import { capitalPlan } from './lending.js';
import { netWorth } from './networth.js';
import { latestSettings } from './settings.js';
import { rentIncrease } from '../../../src/lib/rentalLaw.js';

const num = (v) => Number(v) || 0;
const gbp = (n) => `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`;
const pc = (n) => `${Math.round(n * 10) / 10}%`;
const shift = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export const LABELS = { keep: 'Keep as it is', rent: 'Raise the rent', refinance: 'Refinance', sell: 'Sell', company: 'Move to a company' };

/** Things every property needs, worked out once. */
async function context(db, { on, entityIds = null }) {
  const settings = await latestSettings(db, on);
  const nw = await netWorth(db, { at: on, entityIds });
  return { on, settings, nw, capital: await capitalPlan(db, { at: on, entityIds }), company: await incorporationCheck(db, { on, nw }) };
}

/** The refinance to weigh up: which loans can move, when, and at what rate. */
function newDeal(h, { settings, quoted }) {
  const cfg = settings.property_advice || {};
  const loans = h.loans.filter((l) => num(l.balance) > 0);
  const own = num(quoted) || num(cfg.newRatePercent);
  const rate = own || num(settings.capital_planner?.stressRatePercent);
  const fixed = loans.map((l) => l.fixed_until).filter((d) => d && d > h.on).sort();
  const window = shift(h.on, num(cfg.refinanceWindowDays) || 180);
  const due = loans.filter((l) => !l.fixed_until || l.fixed_until <= window);
  return { loans, rate, assumed: !own, next: fixed[0] || null, due: due.length > 0, noLaterRate: loans.filter((l) => l.fixed_until && l.fixed_until > h.on && l.revert_rate == null).map((l) => l.lender), window: num(cfg.refinanceWindowDays) || 180, cost: num(settings.capital_planner?.refinanceCostGbp) };
}

/** Pick one. Pure: the same figures always give the same answer, so "what would change it" can be found by trying. */
export function decide(h, cfg, a, { market = a.market, rate = a.deal.rate, costsLess = 0 } = {}) {
  const alt = num(cfg.alternativeReturnPercent) / 100;
  const base = project(h, cfg, { costsLess });
  const years = base.years;
  const total = base.hold.total;
  const grow = alt ? ((1 + alt) ** years - 1) / alt : years;
  const gain = (change) => project(h, cfg, { costsLess, ...change }).hold.total - total;
  const options = { keep: { total, yearly: base.hold.rows[0].net } };

  const up = market ? (market - h.rent0 / 12) * 12 : 0;
  if (a.rentReady && up > 0 && h.rent0 / 12 < market * (1 - a.lowRent)) options.rent = { gain: gain({ rentUp: { yearly: up, from: a.rentFrom } }), extra: up };
  if (a.deal.loans.length && rate) {
    options.refinance = { gain: gain({ newRate: rate, switchCost: a.deal.cost }), ready: a.deal.due };
  }
  if (a.move) options.company = { gain: a.move.saving * grow - a.move.oneOff * (1 + alt) ** years };
  options.sell = { total: base.now.grownTo };

  const worth = a.minYearly * years;
  const better = ['rent', 'refinance'].filter((k) => options[k] && options[k].ready !== false && options[k].gain >= worth).sort((x, y) => options[y].gain - options[x].gain);
  // Selling is weighed against the property run as well as it could be, not as it stands.
  const best = total + better.reduce((t, k) => t + options[k].gain, 0);
  const margin = Math.max(worth, Math.abs(best) * a.closeCall);
  options.sell.gain = options.sell.total - best;
  const big = ['sell', 'company'].filter((k) => options[k]?.gain > margin).sort((x, y) => options[y].gain - options[x].gain);
  const pick = big[0] || better[0] || 'keep';
  return { pick, also: better.filter((k) => k !== pick && pick !== 'sell'), options, base, best, margin, close: pick !== 'sell' && Math.abs(options.sell.gain) <= margin ? 'sell' : null };
}

// Two things worth doing together, swapping places, is not a change of mind.
const sameAnswer = (x, d) => x.pick === d.pick || (d.also.includes(x.pick) && x.also.includes(d.pick));

/** Where the answer turns, looking out from today's figure in one direction. */
function turningPoint(run, from, to, d) {
  let good = from;
  for (let i = 1; i <= 24; i++) {
    const v = from + ((to - from) * i) / 24;
    if (sameAnswer(run(v), d)) { good = v; continue; }
    let bad = v;
    for (let j = 0; j < 14; j++) { const mid = (good + bad) / 2; if (sameAnswer(run(mid), d)) good = mid; else bad = mid; }
    return { at: bad, pick: run(bad).pick };
  }
  return null;
}

const becomes = (k) => ({ keep: 'keep it as it is', rent: 'raise the rent', refinance: 'refinance', sell: 'sell', company: 'move it to a company' }[k]);

function whatWouldChangeIt(h, cfg, a, d) {
  const found = [];
  const look = (now, lo, hi, run, say) => {
    for (const to of [lo, hi]) {
      const t = turningPoint(run, now, to, d);
      if (t) found.push({ near: Math.abs(t.at - now) / Math.abs(hi - lo), text: `${say(t.at, to < now)}: ${becomes(t.pick)}.`, to: t.pick });
    }
  };
  const growth = num(cfg.houseGrowthPercent), other = num(cfg.alternativeReturnPercent);
  look(growth, growth - 6, growth + 6, (v) => decide(h, { ...cfg, houseGrowthPercent: v }, a), (v, less) => `${Math.abs(v) < 0.05 ? `Prices ${less ? 'stop growing' : 'grow at all'}` : v < 0 ? `Prices fall ${less ? 'more' : 'less'} than ${pc(-v)} a year` : `Prices grow ${less ? 'less' : 'more'} than ${pc(v)} a year`} (you assume ${pc(growth)})`);
  look(other, 0, other + 8, (v) => decide(h, { ...cfg, alternativeReturnPercent: v }, a), (v, less) => `Your money could earn ${less ? 'less' : 'more'} than ${pc(v)} a year elsewhere (you assume ${pc(other)})`);
  look(h.value, h.value * 0.7, h.value * 1.4, (v) => decide({ ...h, value: v }, cfg, a), (v, less) => `It is worth ${less ? 'less' : 'more'} than about ${gbp(Math.round(v / 1000) * 1000)} (now ${gbp(h.value)})`);
  if (a.deal.loans.length && a.deal.rate) look(a.deal.rate, Math.max(0.5, a.deal.rate - 4), a.deal.rate + 4, (v) => decide(h, cfg, a, { rate: v }), (v, less) => `A new mortgage costs ${less ? 'less' : 'more'} than ${pc(v)} (${a.deal.assumed ? 'assumed' : 'you have'} ${pc(a.deal.rate)})`);
  if (a.market && a.rentReady) look(a.market, a.market * 0.7, a.market * 1.3, (v) => decide(h, cfg, a, { market: v }), (v, less) => `The market rent is ${less ? 'under' : 'over'} about ${gbp(v)} a month (adverts say ${gbp(a.market)})`);
  const bill = h.costs.biggest;
  if (h.costs.basis === 'books' && bill && bill.amount > h.costs.total * 0.2) {
    const without = decide(h, cfg, a, { costsLess: bill.amount });
    if (!sameAnswer(without, d)) found.push({ near: 0, text: `The ${gbp(bill.amount)} bill for ${bill.description} on ${ukDate(bill.date)} was a one-off: ${becomes(without.pick)}.`, to: without.pick });
  }
  return found.sort((x, y) => x.near - y.near).slice(0, 4).map(({ text, to }) => ({ text, to }));
}

async function adviseOn(db, ctx, propertyId, { years = null, newRate = null, forBrief = false } = {}) {
  const { on, settings } = ctx;
  const h = await loadHolding(db, propertyId, { on, settings, nw: ctx.nw });
  if (!h) return null;
  const at = (tab) => `#/property/${encodeURIComponent(propertyId)}/${tab}`;
  const head = { property_id: propertyId, name: h.prop.name, entity_id: h.prop.entity_id, on };
  if (h.missing.length) {
    // A projection needs positive rent even during a vacancy. Today only needs
    // a correction if a live tenancy has a blank rent field. Never project with missing inputs.
    const missing = forBrief ? h.missing.filter(m => m !== RENT_INPUT) : h.missing;
    if (forBrief && h.prop.status !== 'void' && h.tenancies.some(t => t.status !== 'upcoming' && t.rent == null)) {
      missing.push('the rent on the current tenancy');
    }
    return { ...head, pick: null, missing, action: { label: 'Add what is missing', href: at(h.rent0 ? 'value' : 'tenancy') } };
  }
  const own = settings.property_advice || {};
  const cfg = { ...(settings.sell_vs_hold || {}), ...(years ? { years } : {}) };
  const england = h.prop.nation === 'england';

  // ---- rent ----
  const near = await localRent(db, h.prop, { on, settings });
  const single = h.tenancies.length === 1 ? h.tenancies[0] : null;
  const asked = single ? (await db.query("SELECT data FROM tenancy_requests WHERE tenancy_id = $1 AND kind = 'rent' AND status = 'open' LIMIT 1", [single.id])).rows[0] : null;
  const last = single ? (await db.query("SELECT max(data->>'starts_on') AS d FROM tenancy_requests WHERE tenancy_id = $1 AND kind = 'rent' AND status = 'done'", [single.id])).rows[0].d : null;
  const allowed = single && england ? rentIncrease({ tenancy: single, lastIncrease: last, noticeOn: on, noticeMonths: settings.rental_law?.rentNoticeMonths }) : null;
  // ---- refinance and company ----
  const deal = newDeal(h, { settings, quoted: newRate });
  const capital = ctx.capital.entities.flatMap((e) => e.properties).find((p) => p.property_id === propertyId);
  const moved = ctx.company.properties.find((p) => p.property_id === propertyId && !p.missing);
  const a = {
    market: single ? near.middle : null, lowRent: num(settings.agent_watch?.lowRentPercent ?? 10) / 100, rentReady: Boolean(single && !asked), rentFrom: allowed?.earliest || on,
    deal, move: moved ? { saving: moved.yearly.saving, oneOff: moved.oneOff.total } : null,
    closeCall: num(own.closeCallPercent ?? 5) / 100, minYearly: num(own.minYearlyGainGbp ?? 250),
  };
  const d = decide(h, cfg, a);
  const { options: o, base } = d;
  const n = base.years;
  const rent = h.rent0 / 12;
  const equity = h.value - h.debt;
  const over = `over ${n} years`;

  const old = h.valuedOn && h.valuedOn < shift(on, -365);
  const say = {
    keep: () => `It leaves about ${gbp(o.keep.yearly)} a year after costs, interest and tax. Nothing else comes out clearly ahead ${over}.`,
    rent: () => `The rent is ${gbp(rent)} a month. ${near.count} adverts for similar homes nearby have a middle asking rent of ${gbp(near.middle)}. Closing the gap is worth about ${gbp(o.rent.gain)} ${over}, after tax.`,
    refinance: () => `${deal.next ? `Your fixed rate ends on ${ukDate(deal.next)}.` : 'You have no fixed rate now.'} A new deal at ${pc(deal.rate)} instead of the lender's rate is worth about ${gbp(o.refinance.gain)} ${over}, after costs and tax.`,
    sell: () => `Selling and putting the money to work comes out about ${gbp(o.sell.gain)} ahead ${over}, after tax.`,
    company: () => `A company would keep about ${gbp(moved.yearly.saving)} more a year. After ${gbp(moved.oneOff.total)} to move it, you are about ${gbp(o.company.gain)} ahead ${over}.`,
  };
  const actions = {
    keep: null,
    rent: { label: england ? 'Plan the increase' : 'Open the tenancy', href: england ? '#/rental-rules/requests' : at('tenancy') },
    refinance: { label: 'Prepare for a broker', href: `#/lender-pack?entity=${encodeURIComponent(h.prop.entity_id)}&property=${encodeURIComponent(propertyId)}` },
    // Check the price before acting on it; after that, notice is what takes the time.
    sell: old || h.valueSource === 'purchase price' || !england ? { label: 'Update the value', href: at('value') } : { label: 'Check the notice rules', href: '#/rental-rules' },
    company: { label: 'See the full check', href: '#/finance/incorporation' },
  };

  // ---- every option, with its figure or the reason it has none ----
  const list = [
    { key: 'keep', figure: base.hold.total, note: `What you would have after ${n} years: sale, less mortgage and tax, plus the rent kept.` },
    o.rent ? { key: 'rent', gain: o.rent.gain, note: `${gbp(rent)} to ${gbp(near.middle)} a month${allowed ? `, from ${ukDate(allowed.earliest)} at the earliest (${allowed.because})` : '. Check the notice rules where the property is'}.` }
      : { key: 'rent', note: asked ? 'You already have an increase in progress in Rental rules.' : !single ? 'More than one tenancy here, so it can\'t be compared with whole homes.' : !near.middle ? (h.prop.beds == null ? 'Add the number of bedrooms to compare with local rents.' : `${near.count ? `Only ${near.count}` : 'No'} local advert${near.count === 1 ? '' : 's'} saved for this size of home. Comparing needs ${near.need}.`) : `${gbp(rent)} a month is in line with local adverts (${gbp(near.middle)}).`, link: asked ? '#/rental-rules/requests' : !near.middle && single ? '#/rents' : null },
    o.refinance ? { key: 'refinance', ...(deal.due ? { gain: o.refinance.gain } : {}),
      note: [deal.due ? `${pc(deal.rate)} on ${gbp(h.debt)}, with ${gbp(deal.cost)} of costs.` : `Fixed until ${ukDate(deal.next)}. Look again from ${ukDate(shift(deal.next, -deal.window))}.`,
        capital?.worthIt ? `It could also release about ${gbp(capital.release)}, costing about ${gbp(capital.release * deal.rate / 100)} a year in interest.` : ''].filter(Boolean).join(' ') }
      : { key: 'refinance', note: 'No mortgage recorded here.' + (capital?.worthIt ? ` A new one could release about ${gbp(capital.release)}.` : '') },
    { key: 'sell', gain: o.sell.gain, note: `${gbp(base.now.cash)} in hand after costs, mortgage${base.now.erc ? ', early repayment charge' : ''} and tax.${england ? ' Selling it empty needs notice: see Rental rules.' : ''}`, link: england ? '#/rental-rules' : null },
    h.company ? { key: 'company', note: 'Already in a company.' } : a.move ? { key: 'company', gain: o.company.gain, note: `${moved.yearly.saving >= 0 ? `Saves ${gbp(moved.yearly.saving)}` : `Costs ${gbp(-moved.yearly.saving)} more`} a year and costs ${gbp(moved.oneOff.total)} to move, before any reliefs. Ask an accountant.` } : { key: 'company', note: 'Not enough figures to compare.' },
  ].map((x) => ({ ...x, label: LABELS[x.key], ...(x.gain !== undefined ? { gain: Math.round(x.gain) } : {}), picked: x.key === d.pick }));

  // ---- things to check, most useful first ----
  const checks = [
    h.valueSource === 'purchase price' && { text: 'The value is what you paid. Add a valuation.', href: at('value') },
    h.valueSource !== 'purchase price' && old && { text: `The valuation is from ${ukDate(h.valuedOn)}.`, href: at('value') },
    h.costs.basis === 'estimate' && { text: `Costs are estimated: the books cover ${h.costs.months} of the last 12 months for this property.`, href: at('money') },
    h.costs.basis === 'books' && h.costs.categories.some((c) => c.estimated) && { text: `${h.costs.categories.filter((c) => c.estimated).map((c) => c.category).join(' and ')} estimated: none in the books.`, href: at('money') },
    deal.loans.length > 0 && deal.assumed && { text: `No quoted mortgage rate, so ${pc(deal.rate)} (your lender stress rate) is used.`, href: null },
    deal.noLaterRate.length > 0 && { text: `Add the rate ${deal.noLaterRate.join(' and ')} charges once the fix ends. Until then the fixed rate is assumed to carry on.`, href: at('loans') },
    !h.company && h.owners.some((x) => !x.incomeKnown) && { text: 'An owner\'s other income is missing, so tax may be too low.', href: '#/owners/people' },
  ].filter(Boolean);

  return {
    ...head, pick: d.pick, label: LABELS[d.pick], why: say[d.pick](), action: actions[d.pick], gain: d.pick === 'keep' ? 0 : Math.round(o[d.pick].gain), years: n,
    also: d.also.map((k) => ({ key: k, label: LABELS[k], why: say[k](), action: actions[k] })),
    close: d.close ? `Selling is close: about ${gbp(Math.abs(o.sell.gain))} ${o.sell.gain > 0 ? 'ahead' : 'behind'}, too little to act on.` : null,
    fixEnds: deal.next && deal.next <= shift(on, deal.window) ? deal.next : null,
    options: list, changes: whatWouldChangeIt(h, cfg, a, d), checks,
    figures: {
      value: h.value, valuedOn: h.valuedOn, debt: h.debt, equity, rent: Math.round(rent), costs: { ...h.costs, total: Math.round(h.costs.total) },
      interest: base.hold.rows[0].interest, tax: base.hold.rows[0].tax, net: base.hold.rows[0].net, returnPercent: equity > 0 ? Math.round((base.hold.rows[0].net / equity) * 1000) / 10 : null,
      marketRent: near.middle, newRate: deal.loans.length ? deal.rate : null, newRateAssumed: deal.assumed,
    },
    assumptions: { houseGrowthPercent: num(cfg.houseGrowthPercent), rentGrowthPercent: num(cfg.rentGrowthPercent), alternativeReturnPercent: num(cfg.alternativeReturnPercent) },
  };
}

export async function propertyAdvice(db, propertyId, { on = today(), years = null, newRate = null } = {}) {
  const prop = (await db.query('SELECT entity_id, status FROM properties WHERE id = $1', [propertyId])).rows[0];
  if (!prop) return null;
  if (prop.status === 'sold') return { property_id: propertyId, pick: null, sold: true };
  return adviseOn(db, await context(db, { on, entityIds: [prop.entity_id] }), propertyId, { years, newRate });
}

/** One line for each property, most to gain first, then those that need figures. */
export async function portfolioAdvice(db, { on = today(), entityIds = null, forBrief = false } = {}) {
  const ctx = await context(db, { on, entityIds });
  const out = [];
  for (const p of ctx.nw.entities.flatMap((e) => e.properties)) {
    const a = await adviseOn(db, ctx, p.property_id, { forBrief });
    out.push({ property_id: a.property_id, name: a.name, entity_id: a.entity_id, pick: a.pick, label: a.label || null, why: a.why || null, gain: a.gain ?? null, years: a.years || null, fixEnds: a.fixEnds || null, missing: a.missing || null, action: a.action });
  }
  return out.sort((a, b) => (a.pick ? 0 : 1) - (b.pick ? 0 : 1) || (b.gain || 0) - (a.gain || 0) || a.name.localeCompare(b.name));
}
