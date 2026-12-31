import { longUkDate as ukDate } from '../../../src/lib/ukDate.js';
// How the whole portfolio is doing, for Finance > Reports: one return, what makes it up, how each
// property does, what is at risk and what would help most. Everything is the next 12 months at today's
// rents and rates, before tax. House price growth is an assumption, so it is always given on its own.
// The words come from fixed rules (settings: performance), never from an AI model.
import { cashOnCash, netYield, npv, returnOnEquity, totalReturn, verdict } from '../../../src/lib/finance/returns.js';
import { dealForecast, xirr } from '../../../src/lib/finance/deal.js';
import { analyseDeal } from '../../../src/lib/analyse.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions } from '../../../src/lib/defaults.js';
import { booksWhere, isBorrowing } from './ledgerPolicy.js';
import { isCompanyCost, loadHolding, project, runningCosts, yearInterest } from './holding.js';
import { today } from './ids.js';
import { AFTER_PURCHASE, netWorth } from './networth.js';
import { latestSettings } from './settings.js';
import { monthlyRent } from './tenancies.js';

const num = (v) => Number(v) || 0;
const round = (n) => Math.round(n) + 0;
const pct = (n) => (n == null ? null : Math.round(n * 1000) / 10);
const gbp = (n) => `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`;
const daysTo = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** A year of one property, let at `rent` a year. `costs` are for that rent. */
function yearOf(h, { rent, costs, cfg }) {
  const kept = rent * (1 - num(cfg.voidPercent) / 100);
  const spend = costs.basis === 'books' ? costs.total - (rent - kept) * costs.perRent : kept * costs.perRent + costs.flat;
  const interest = yearInterest(h.loans, h.on);
  const repaid = h.loans.filter((l) => l.repayment_type === 'repayment' && l.monthly_payment)
    .reduce((t, l) => t + Math.max(0, num(l.monthly_payment) * 12 - yearInterest([l], h.on)), 0);
  return { rent: kept, costs: spend, interest, repaid, income: kept - spend - interest, cash: kept - spend - interest - repaid };
}

/** Every measure for one property, given a year of it. */
function measures(h, y, { growthPercent, cashIn, cfg, plan }) {
  const equity = h.value - h.debt;
  const growth = h.value * growthPercent / 100;
  // From here on: keep what it would sell for tied up, take each year's cash, then sell.
  const sell = num(plan.sellingCostPercent) / 100;
  const ahead = project({ ...h, rent0: y.rent, costs: y.basis }, plan);
  const flows = [{ t: 0, amount: -(h.value * (1 - sell) - h.debt) },
    ...ahead.hold.rows.map((r) => ({ t: r.year, amount: r.rent - r.costs - r.interest })),
    { t: ahead.years, amount: ahead.hold.endValue * (1 - sell) - h.debt }];
  const worth = flows[0].amount < 0;
  return {
    grossYield: pct(h.value ? y.rent / h.value : null),
    netYield: pct(netYield({ rent: y.rent, costs: y.costs, value: h.value })),
    cashOnCash: pct(cashOnCash({ cash: y.cash, cashIn })),
    returnOnEquity: pct(returnOnEquity({ income: y.income, equity })),
    totalReturn: pct(totalReturn({ income: y.income, growth, equity })),
    irr: worth ? pct(xirr(flows)) : null,
    npv: worth ? round(npv(flows, num(cfg.requiredReturnPercent) / 100)) : null,
  };
}

// The two overview panels use observed months. A known gap after a tenancy
// is a zero-rent month, while an unexplained gap in the books is not.
export function trailingYear(lines,tenancies,on){
  const end=new Date(on.slice(0,7)+'-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth()-11);
  const start=end.toISOString().slice(0,10);
  const actual=lines.filter(l=>l.date>=start && l.date<=on);
  const months=new Set(actual.map(l=>l.date.slice(0,7)));
  for(let i=0;i<12;i++){
    const date=end.toISOString().slice(0,10);
    const month=date.slice(0,7);
    if(tenancies.some(t=>t.ended_on && t.ended_on<date) &&
       !tenancies.some(t=>t.start_on?.slice(0,7)<=month && (!t.ended_on || t.ended_on>=date))) months.add(month);
    end.setUTCMonth(end.getUTCMonth()+1);
  }
  if(!months.size)return null;
  let rent=0,costs=0,interest=0;
  for(const l of actual){
    if(num(l.amount)>0 && /\brent/i.test(l.category||'')) rent+=num(l.amount);
    else if(num(l.amount)<0){
      if(isBorrowing(l)||/interest/i.test(l.category||''))interest-=num(l.amount);
      else costs-=num(l.amount);
    }
  }
  const scale=12/months.size;
  return {months:months.size,rent:rent*scale,costs:costs*scale,interest:interest*scale};
}

async function oneProperty(db, id, { on, settings, nw, cfg, plan, growthPercent }) {
  const h = await loadHolding(db, id, { on, settings, nw });
  const { prop } = h;
  const at = (section) => `/property/${id}/${section}`;
  const missing = [];
  const miss = (text, section, short) => missing.push({ property_id: id, property: prop.name, text, short, href: at(section) });

  const tenancies = (await db.query('SELECT * FROM tenancies WHERE property_id = $1 ORDER BY start_on DESC NULLS LAST', [id])).rows;
  const last = tenancies.filter((t) => monthlyRent(t) && !(t.start_on > on)).sort((a, b) => String(b.ended_on || '').localeCompare(String(a.ended_on || '')))[0];
  const empty = !h.tenancies.length;
  const emptySince = empty ? last?.ended_on || prop.acquired_on || null : null;
  const lastRent = empty && last ? monthlyRent(last) : null;

  // Money from the books since it was bought: works before the first letting are part of its cost.
  const lines = (await db.query(
    `SELECT l.date::text AS date, l.amount, l.category, l.description, l.capital_or_revenue FROM ledger_lines l JOIN properties p ON p.id = l.property_id
      WHERE l.property_id = $1 AND l.date <= $2 AND ${AFTER_PURCHASE} AND ${booksWhere('l')}`, [id, on])).rows;
  const own = lines.filter((l) => l.capital_or_revenue !== 'capital' && !isCompanyCost(l, settings.company_costs) && !(isBorrowing(l) && num(l.amount) > 0));
  const firstLet = [...tenancies.map((t) => t.start_on), ...own.filter((l) => num(l.amount) > 0).map((l) => l.date)].filter(Boolean).sort()[0] || null;
  const beforeLet = own.filter((l) => num(l.amount) < 0 && (!firstLet || l.date < firstLet) && prop.acquired_on);
  const works = -beforeLet.reduce((t, l) => t + num(l.amount), 0);
  const received = own.filter((l) => !beforeLet.includes(l)).reduce((t, l) => t + num(l.amount), 0);
  // A loan often arrives just before the purchase, so this looks at every date.
  const borrowed = (await db.query(`SELECT l.amount, l.category FROM ledger_lines l WHERE l.property_id = $1 AND l.date <= $2 AND ${booksWhere('l')}`, [id, on])).rows
    .filter((l) => isBorrowing(l) && num(l.amount) > 0).reduce((t, l) => t + num(l.amount), 0);

  const cost = h.baseCost == null ? null : h.baseCost + works;
  const cashIn = cost == null ? null : cost - h.debt;
  if (h.value == null) miss('No value. Add a valuation or the purchase price.', 'value', 'value');
  else if (h.valueSource === 'purchase price') miss('No valuation, so the price paid is used.', 'value', 'valuation');
  else if (h.valuedOn && daysTo(h.valuedOn, on) > num(cfg.oldValueMonths) * 30.4) miss(`The value is from ${ukDate(h.valuedOn)}.`, 'value', 'newer valuation');
  if (prop.purchase_price == null) miss('No purchase price, so the gain and cash on cash can’t be worked out.', 'value', 'purchase price');
  else if (prop.purchase_costs == null) miss('No buying costs (stamp duty, legal fees), so cash on cash looks a little better than it is.', 'value', 'buying costs');
  if (borrowed > 0 && !h.loans.length) miss(`${gbp(borrowed)} of borrowing is in the books but not in Loans, so what you owe and pay may be too low.`, 'loans', 'loan terms');
  for (const l of h.loans) {
    if (l.balance == null || l.rate == null) miss(`The ${l.lender} loan has no ${l.balance == null ? 'balance' : 'rate'}.`, 'loans', 'loan terms');
    else if (l.fixed_until && daysTo(on, l.fixed_until) < 365 && l.revert_rate == null) miss(`The ${l.lender} loan has no rate for after its fix ends, so today’s is used.`, 'loans', 'rate after the fix');
  }

  const base = {
    property_id: id, entity_id: prop.entity_id, name: prop.name, status: prop.status, value: h.value, valuedOn: h.valuedOn, valueSource: h.valueSource, debt: round(h.debt),
    equity: h.value == null ? null : round(h.value - h.debt), empty, emptySince, monthRent: empty ? null : round(h.rent0 / 12), lastRent,
    acquiredOn: prop.acquired_on || null, cost: cost == null ? null : round(cost), cashIn: cashIn == null ? null : round(cashIn), allCashOut: cashIn != null && cashIn <= 0,
    gain: cost == null || h.value == null ? null : round(h.value - cost), received: lines.length ? round(received) : null,
    ltv: h.value ? pct(h.debt / h.value) : null, missing,
    forecast: await forecastFor(db, id),
    loans: h.loans.map((l) => ({ id: l.id, lender: l.lender, balance: num(l.balance), rate: l.rate == null ? null : num(l.rate), after: l.revert_rate == null ? null : num(l.revert_rate), fixedUntil: l.fixed_until || null })),
  };
  // Return on investment since it was bought: what came in, plus the gain, over the cash still in it.
  base.roi = base.gain != null && cashIn > 0 && base.received != null ? pct((received + base.gain) / cashIn) : null;
  if (h.value == null) return { ...base, now: null, ifLet: null, verdict: verdict(null) };

  const costsAt = (yearRent) => runningCosts(db, prop, { on, settings, yearRent, insurance: h.insurance });
  // Empty: certificates and insurance still cost, and there is no agent to pay.
  const upkeep = num(settings.cashflow?.compliancePerPropertyGbp) + h.insurance;
  const full = !empty ? h.costs || await costsAt(0) : lastRent ? await costsAt(lastRent * 12) : null;
  if (full?.basis === 'estimate') miss(`Running costs are estimated: the books cover ${full.months} of the last 12 months.`, 'money', 'books');
  const whole = (rent, costs) => {
    const y = yearOf(h, { rent, costs, cfg });
    // The years ahead start from the same rent and costs.
    const m = measures(h, { ...y, basis: { ...costs, basis: 'books', total: y.costs } }, { growthPercent, cashIn, cfg, plan });
    return { rent: round(y.rent), costs: round(y.costs), interest: round(y.interest), repaid: round(y.repaid), income: round(y.income), cash: round(y.cash), growth: round(h.value * growthPercent / 100), basis: costs.basis, ...m };
  };
  const past=trailingYear(own.filter(l=>!beforeLet.includes(l)),tenancies,on);
  if(past){
    const income=past.rent-past.costs-past.interest;
    const y={...past,income,cash:income,basis:{basis:'books',total:past.costs,perRent:0,flat:past.costs}};
    const metrics=measures(h,y,{growthPercent,cashIn,cfg,plan});
    base.history={...y,...metrics,growth:round(h.value*growthPercent/100),verdict:verdict(metrics.totalReturn,cfg)};
  }
  const now = empty ? whole(0, { basis: 'estimate', total: upkeep, perRent: 0, flat: upkeep }) : whole(h.rent0, full);
  const ifLet = empty && lastRent ? whole(lastRent * 12, full) : null;
  return { ...base, now, ifLet, verdict: verdict(now.totalReturn, cfg) };
}

/**
 * What the deal said this property would do. The appraisal kept when the purchase was started (purchases.js) is best;
 * without one it is the linked deal as it stands now, and `on` is null.
 */
async function forecastFor(db, id) {
  const kept = (await db.query("SELECT data->'baseline' AS kept FROM projects WHERE property_id = $1 AND data->'baseline'->'inputs' IS NOT NULL ORDER BY created_at LIMIT 1", [id])).rows[0]?.kept;
  let inputs = kept?.inputs;
  let A = kept?.assumptions;
  if (!kept) {
    const deal = (await db.query("SELECT data FROM deals WHERE property_id = $1 OR data->>'propertyId' = $1 ORDER BY id LIMIT 1", [id])).rows[0]?.data;
    if (!deal) return null;
    const saved = (await db.query("SELECT value FROM app_state WHERE key = 'assumptions'")).rows[0]?.value;
    ({ inputs, A } = analyseDeal(deal, mergeAssumptions(DEFAULT_ASSUMPTIONS, saved), DEFAULT_BUY_BOX));
  }
  if (!['purchasePrice', 'rent', 'arv'].every((k) => inputs[k] > 0)) return null;
  const f = dealForecast(inputs, mergeAssumptions(DEFAULT_ASSUMPTIONS, A));
  return { on: kept?.on || null, monthRent: round(f.monthRent), cost: round(f.cost), value: round(f.value), cashIn: round(f.cashIn), allCashOut: f.cashIn <= 0, netYield: pct(f.netYield), cash: round(f.cash), cashOnCash: pct(f.cashOnCash) };
}

const add = (list, key) => list.reduce((t, x) => t + num(x?.[key]), 0);

/** The four checks beside the verdict: { id, label, value, tone, detail }. */
function checksFor({ on, cfg, rows, totals, fixes }) {
  const out = [];
  const negative = rows.filter((p) => p.now?.income < 0);
  out.push({ id: 'rent', label: 'Rent after all costs', value: `${gbp(totals.income)} a year`, tone: totals.income < 0 ? 'danger' : negative.length ? 'warning' : 'success',
    detail: negative.length ? `${negative.map((p) => p.name).join(' and ')} cost${negative.length === 1 ? 's' : ''} more than ${negative.length === 1 ? 'it brings' : 'they bring'} in` : 'Every property pays for itself' });
  if (totals.ltv != null) {
    out.push({ id: 'borrowing', label: 'Borrowing against value', value: `${totals.ltv}%`, tone: totals.ltv > cfg.ltvActPercent ? 'danger' : totals.ltv >= cfg.ltvLookPercent ? 'warning' : 'success', detail: `Your limit is ${cfg.ltvActPercent}%` });
  }
  for (const f of fixes) {
    out.push({ id: `fix-${f.id}`, label: `${f.property || f.lender}: fixed rate ${f.days < 0 ? 'ended' : 'ends'} ${ukDate(f.fixedUntil)}`, value: f.days < 0 ? 'Ended' : `${f.days} days`,
      tone: f.days < cfg.fixActDays ? 'danger' : f.days <= cfg.fixLookDays ? 'warning' : 'success',
      detail: f.extra > 0 ? `${f.rate}% goes to ${f.after}%, ${gbp(f.extra)} a year more` : `${f.rate}% now`, href: f.property_id ? `/property/${f.property_id}/loans` : '/finance/loans' });
  }
  const empties = rows.filter((p) => p.empty);
  const long = empties.some((p) => p.status !== 'refurb' && (!p.emptySince || daysTo(p.emptySince, on) > cfg.emptyActDays));
  if (rows.length) out.push({ id: 'let', label: 'Properties earning rent', value: `${rows.length - empties.length} of ${rows.length}`, tone: long ? 'danger' : empties.length ? 'warning' : 'success',
    detail: empties.length ? empties.map((p) => `${p.name} is empty${p.emptySince ? ` since ${ukDate(p.emptySince)}` : ''}`).join(', ') : 'All let' });
  return out;
}

/** Saved month by month, for the owners asked for. A month counts only if every one of them has it. */
async function trendFor(db, entityIds) {
  const { rows } = await db.query('SELECT * FROM performance_months WHERE entity_id = ANY($1) ORDER BY month', [entityIds]);
  const by = new Map();
  for (const r of rows) by.set(r.month, [...(by.get(r.month) || []), r]);
  const most = Math.max(0, ...[...by.values()].map((m) => m.length));
  return [...by].filter(([, m]) => m.length === most).slice(-24).map(([month, m]) => {
    const equity = add(m, 'value') - add(m, 'debt');
    return { month, value: round(add(m, 'value')), debt: round(add(m, 'debt')), equity: round(equity), income: round(add(m, 'income')), totalReturn: pct(totalReturn({ income: add(m, 'income'), growth: add(m, 'growth'), equity })) };
  });
}

export async function performance(db, { on = today(), entityIds = null } = {}) {
  const settings = await latestSettings(db, on);
  const cfg = { requiredReturnPercent: 7, strongAbovePercent: 3, voidPercent: 4, ltvLookPercent: 65, ltvActPercent: 75, fixLookDays: 183, fixActDays: 92, emptyActDays: 60, oldValueMonths: 18, ...settings.performance };
  const plan = { years: 10, sellingCostPercent: 1.5, houseGrowthPercent: 3, rentGrowthPercent: 3, ...settings.sell_vs_hold };
  const growthPercent = num(plan.houseGrowthPercent);
  const nw = await netWorth(db, { at: on, entityIds });
  const ids = nw.entities.map((e) => e.entity_id);
  const rows = [];
  for (const e of nw.entities) for (const p of e.properties) rows.push({ ...(await oneProperty(db, p.property_id, { on, settings, nw, cfg, plan, growthPercent })), entity: e.name, entityColor: e.color });
  const counted = rows.filter((p) => p.now);

  // Loans not tied to a property, and the company's own costs, count for the whole but not against any one property.
  const loose = (await db.query('SELECT * FROM loans WHERE entity_id = ANY($1) AND property_id IS NULL', [ids])).rows;
  const overheads = round(-(await db.query(
    `SELECT l.amount, l.category, l.description FROM ledger_lines l WHERE l.entity_id = ANY($1) AND l.amount < 0 AND l.date > $2::date - 365 AND l.date <= $2::date
      AND l.capital_or_revenue IS DISTINCT FROM 'capital' AND ${booksWhere('l')}`, [ids, on])).rows.filter((l) => isCompanyCost(l, settings.company_costs)).reduce((t, l) => t + num(l.amount), 0));

  const sum = (pick) => {
    const years = counted.map(pick);
    const value = add(counted, 'value');
    const debt = add(counted, 'debt') + add(loose, 'balance');
    const equity = value - debt;
    const income = add(years, 'income') - overheads - yearInterest(loose, on);
    const growth = add(years, 'growth');
    return {
      value: round(value), debt: round(debt), equity: round(equity), rent: round(add(years, 'rent')), income: round(income), growth: round(growth), ltv: value ? pct(debt / value) : null,
      netYield: pct(netYield({ rent: add(years, 'rent'), costs: add(years, 'costs'), value })), returnOnEquity: pct(returnOnEquity({ income, equity })), totalReturn: pct(totalReturn({ income, growth, equity })),
    };
  };
  const totals = sum((p) => p.now);
  const waiting = counted.filter((p) => p.ifLet);
  const allLet = waiting.length ? sum((p) => p.ifLet || p.now) : null;
  const known = counted.filter((p) => p.cashIn != null);
  if (known.length && known.length === counted.length) totals.cashOnCash = pct(cashOnCash({ cash: add(known.map((p) => p.now), 'cash') - overheads - yearInterest(loose, on), cashIn: add(known, 'cashIn') - add(loose, 'balance') }));

  const loans = [...rows.flatMap((p) => p.loans.map((l) => ({ ...l, property: p.name, property_id: p.property_id }))),
    ...loose.map((l) => ({ id: l.id, lender: l.lender, balance: num(l.balance), rate: l.rate == null ? null : num(l.rate), after: l.revert_rate == null ? null : num(l.revert_rate), fixedUntil: l.fixed_until || null }))];
  const fixes = loans.filter((l) => l.fixedUntil).map((l) => ({ ...l, days: daysTo(on, l.fixedUntil), extra: l.after != null && l.rate != null ? round(l.balance * (l.after - l.rate) / 100) : 0 })).sort((a, b) => a.days - b.days);
  const missing = rows.flatMap((p) => p.missing);
  const checks = checksFor({ on, cfg, rows, totals, fixes });
  const observed=rows.filter(p=>p.history);
  const losses=observed.filter(p=>p.history.income<0);
  const monthly=observed.reduce((sum,p)=>sum+p.history.income,0)/12;
  checks[0]={id:'rent',label:'Average monthly property income after costs',
    value:observed.length?gbp(monthly):'No data',
    tone:!observed.length?'neutral':monthly<0?'danger':losses.length||observed.length<rows.length?'warning':'success',
    detail:[observed.length+' of '+rows.length+' properties with data in the last 12 months',losses.length?'Losses at '+losses.map(p=>p.name).join(', '):''].filter(Boolean).join(' · ')};


  // What would help most, worth the most first.
  const moves = [
    ...waiting.map((p) => ({ id: `let-${p.property_id}`, title: `Let ${p.name} again`, detail: `at ${gbp(p.lastRent)} a month, its last rent`, gain: p.ifLet.income - p.now.income, href: `/property/${p.property_id}/tenancy` })),
    ...fixes.filter((f) => f.extra > 0 && f.days >= 0 && f.days <= 365).map((f) => ({ id: `fix-${f.id}`, title: `Get a new rate for ${f.property || f.lender}`, detail: `before ${ukDate(f.fixedUntil)}, when it goes to ${f.after}%`, gain: f.extra, upTo: true, href: f.property_id ? `/property/${f.property_id}/loans` : '/finance/loans' })),
  ].filter((m) => m.gain > 0).sort((a, b) => b.gain - a.gain);

  const weakest = counted.filter((p) => p.now.totalReturn != null).sort((a, b) => a.now.totalReturn - b.now.totalReturn);
  return {
    on, required: num(cfg.requiredReturnPercent), growthPercent, years: num(plan.years), voidPercent: num(cfg.voidPercent),
    totals, allLet, overheads, verdict: verdict(totals.totalReturn, cfg),
    properties: [...weakest, ...counted.filter((p) => !weakest.includes(p)), ...rows.filter((p) => !p.now)], checks, moves, missing,
    trust: !counted.length ? 'No' : missing.length ? 'Partly' : 'Yes', leftOut: rows.filter((p) => !p.now).map((p) => p.name), trend: await trendFor(db, ids),
  };
}

/** Keeps this month's figures for each owner. Run often: the last one of a month is what stays. */
export async function keepMonth(db, on = today()) {
  const { rows } = await db.query('SELECT id FROM entities WHERE archived_at IS NULL');
  let kept = 0;
  for (const { id } of rows) {
    const { totals: t, properties } = await performance(db, { on, entityIds: [id] });
    if (!properties.length) continue;
    await db.query(
      `INSERT INTO performance_months (entity_id, month, taken_on, value, debt, income, growth) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (entity_id, month) DO UPDATE SET taken_on = $3, value = $4, debt = $5, income = $6, growth = $7`,
      [id, on.slice(0, 7), on, t.value, t.debt, t.income, t.growth]);
    kept += 1;
  }
  return kept;
}
