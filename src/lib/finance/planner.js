// The sums behind the strategy planner: month by month, what a portfolio could become. Pure functions.
// Month 0 is the plan's `start` (YYYY-MM). `src/lib/strategyPlan.js` builds the input from records and your changes.
import { calculateMonthlyPayment } from './amortisation.js';
import { addMonths } from '../rentalLaw.js';
import { gainExempt } from './capitalGains.js';
import { purchaseTax } from './tax.js';

const pow = Math.pow;
export const HOUSE = { area: null, beds0: 2, beds: 2, level: 'std' };
/** How rent, value and works change with bedrooms, against a 2 bed. Rents follow ONS averages; the rest are estimates. */
export const BEDS = { 1: { rent: 0.767, value: 0.78, works: 0.85 }, 2: { rent: 1, value: 1, works: 1 }, 3: { rent: 1.219, value: 1.12, works: 1.15 }, 4: { rent: 1.412, value: 1.28, works: 1.35 } };
/** How much work: its cost against the typical house, what each £1 adds against the typical house, and the months it takes. */
export const LEVELS = { light: { name: 'Light', cost: 0.5, gain: 0.8, months: 2 }, std: { name: 'Standard', cost: 1, gain: 1, months: 3 }, full: { name: 'Full', cost: 1.8, gain: 0.75, months: 5 } };
export const RISK = {
  careful: { label: 'careful', ltv: 0.65, cap: 0.6, gap: 18, stress: 0.03 },
  balanced: { label: 'balanced', ltv: 0.75, cap: 0.7, gap: 12, stress: 0.02 },
  bold: { label: 'bold', ltv: 0.75, cap: 0.75, gap: 6, stress: 0.01 },
};
export const ROUTES = {
  buy: { name: 'Refinance and buy', short: 'Refinance' },
  save: { name: 'Save and buy', short: 'Save, buy' },
  pay: { name: 'Pay down loans', short: 'Pay down' },
  fund: { name: 'Invest in funds', short: 'Funds' },
};
export const METRIC = { net: 'net', income: 'income', cash: 'ready' };

/** Used only where neither your records nor your settings have a figure. */
export const DEFAULTS = {
  start: '2027-01', until: 2036, goal: 'net', risk: 'balanced', cash: 0, monthly: 0, reserve: 10000, growth: 0.03, rentGrowth: 0.03, rate: 0.055, fee: 0.015, feeFlat: 0, costs: 0.3,
  savings: 0.03, funds: 0.07, stress: 0.055, icrCompany: 1.25, icrPersonal: 1.45, price: 85000, refurb: 15000, after: 115000, rent: 700, legal: 2500, extraRoom: 12000, nation: 'england',
  base: { price: 110000, rent: 700 }, house: HOUSE, areas: {}, homes: [], debts: [], overheads: 0, company: true, steps: {}, extras: [], maxBuys: 99, gap: null, take: 1,
  shock: 0, overrun: 0, lowVal: 0, empty: 0, letLate: 0, sellCost: 0.02, taxOn: false, taxCompany: 0.19, taxPersonal: 0.22, gainsPersonal: 0.24, gainsAllowance: 3000,
};
const filled = (input) => ({ ...DEFAULTS, ...input });

/** Months from the plan's first month to a date or a year and month. */
export const monthIndex = (start, on) => (Number(on.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(on.slice(5, 7)) - Number(start.slice(5, 7));
export const lastMonth = (A) => monthIndex(A.start, `${A.until}-12`);

/**
 * What a house of this area, size and level of works should cost, be worth and rent for. Everything is scaled from
 * the typical house (a 2 bed whose area has the figures in `base`), so changing that moves every suggestion with it.
 */
export function derive(input, spec = {}) {
  const A = filled(input);
  const chosen = spec.area || spec.beds || spec.beds0 || spec.level;
  const typical = { ...A.house };
  if (chosen) for (const k of ['price', 'refurb', 'after', 'rent']) delete typical[k];
  const h = { ...HOUSE, ...typical, ...spec };
  if (!A.areas[h.area] && h.price == null) h.area = Object.keys(A.areas)[0] || null;
  const area = A.areas[h.area] || A.base;
  const L = LEVELS[h.level];
  const worth = (beds) => A.after * (area.price / A.base.price) * BEDS[beds].value;
  const kit = A.refurb * L.cost * BEDS[h.beds0].works;
  const each = A.refurb > 0 ? (A.after - A.price) / A.refurb : 0; // what £1 of works adds on the typical house
  const added = Math.max(0, h.beds - h.beds0);
  const own = (key, v) => (h[key] != null ? h[key] : v);
  return {
    ...h,
    price: own('price', Math.max(1000, Math.round((worth(h.beds0) - kit * L.gain * each) / 100) * 100)),
    refurb: own('refurb', Math.round((kit + added * A.extraRoom) / 100) * 100),
    after: own('after', Math.round(worth(h.beds) / 100) * 100),
    rent: own('rent', Math.round((A.rent * (area.rent / A.base.rent) * BEDS[h.beds].rent) / 5) * 5),
    months: L.months + added,
  };
}

/** The most a lender would usually offer: a share of the value, or what the rent covers, whichever is less. */
const lend = (value, rent, ltv, cover, stress) => Math.max(0, Math.floor(Math.min(value * ltv, (rent * 12) / (cover * stress)) / 500) * 500);

export function simulate(input, route, months) {
  const A = filled(input);
  const R = RISK[A.risk];
  const gap = A.gap || R.gap;
  const M = months || lastMonth(A);
  const rate = A.rate + A.shock;
  const g = pow(1 + A.growth, 1 / 12) - 1;
  const typical = derive(A);
  const cover = (company) => (company ? A.icrCompany : A.icrPersonal);
  const props = A.homes.map((h) => ({
    components: h.components?.map((c) => ({ ...c, rate: (c.rate ?? A.rate) + (c.fix == null ? A.shock : 0) })),
    id: h.id, name: h.name, old: true, company: h.company, value: h.value || 0, loan: h.loan || 0, rate: (h.rate ?? A.rate) + (h.fix == null ? A.shock : 0), after: h.after, fix: h.fix ?? null, pay: h.pay || 0,
    rent: h.rent || 0, letFrom: (h.letFrom || 0) + (h.empty ? A.letLate : 0), costs: h.costs ?? A.costs, refi: h.refi ?? null, newLoan: h.newLoan ?? null, sell: h.sell ?? null, cost: h.cost ?? null, residence: h.residence || null, was: h.loan || 0,
  }));
  const loose = A.debts.reduce((t, d) => t + d.balance, 0);
  const looseCost = A.debts.reduce((t, d) => t + (d.balance * (d.rate || 0)) / 12, 0);
  let cash = A.cash; let funds = 0; let last = -99; let bought = 0; let lowest = Infinity; let short = null;
  const val = () => props.reduce((t, p) => t + p.value, 0);
  const debt = () => loose + props.reduce((t, p) => t + p.loan, 0);
  const parts = { start: A.cash + val() - debt(), saved: 0, growth: 0, uplift: 0, profit: 0, costs: 0 };
  const homes = []; const out = []; const events = []; const buys = [];
  const ev = (e) => events.push(e);
  const rentAt = (p, m) => p.rent * pow(1 + A.rentGrowth, m / 12);
  const netRent = (p, m) => (m >= p.letFrom ? rentAt(p, m) * (1 - p.costs) * (1 - A.empty) : 0);
  const interest = (p, extra = 0) => p.components?.length
    ? p.components.reduce((sum, c) => sum + c.loan * (c.rate + extra) / 12, 0)
    : p.loan * (p.rate + extra) / 12;
  const homesProfit = (m, extra = 0) => props.reduce((t, p) => t + netRent(p, m) - interest(p, extra), 0) - looseCost - A.overheads;
  // Unless you say otherwise a refinance stops where the rent, after costs, would still cover the interest if rates rose.
  const comfortable = (p, m) => Math.max(0, Math.floor((rentAt(p, m) * (1 - p.costs) * 12) / (rate + R.stress) / 500) * 500);
  // Company profits are taxed after interest. Your own are taxed on the rent, with a credit at the basic rate for the interest.
  const tax = (m) => {
    if (!A.taxOn) return 0;
    const sum = (co, f) => props.filter((p) => Boolean(p.company) === co).reduce((t, p) => t + f(p), 0);
    const company = sum(true, (p) => netRent(p, m) - interest(p)) - A.overheads;
    const mine = sum(false, (p) => netRent(p, m)) * A.taxPersonal - sum(false, (p) => interest(p)) * Math.min(A.taxPersonal, DEFAULTS.taxPersonal);
    return Math.max(0, company) * A.taxCompany + Math.max(0, mine);
  };

  for (let m = 0; m <= M; m++) {
    if (m > 0) {
      for (const p of props) {
        const up = p.value * g; p.value += up; parts.growth += up;
        p.due = 0;
        for (const c of p.components?.length ? p.components : [p]) {
          c.principal = c.pay > 0 ? Math.min(c.loan, Math.max(0, c.pay - interest(c))) : 0;
          p.due += c.principal;
        }
      }
      const grown = (funds * A.funds) / 12;
      const profit = homesProfit(m) - tax(m) + (Math.max(0, cash) * A.savings) / 12;
      for (const p of props) if (p.due) { for (const c of p.components || []) c.loan -= c.principal; p.loan -= p.due; cash -= p.due; }
      funds += grown; cash += profit + A.monthly;
      parts.profit += profit + grown; parts.saved += A.monthly;
    }
    for (const x of A.extras) if (x.month === m) { cash += x.amount; parts.saved += x.amount; ev({ m, type: 'cash', row: 'cash', title: x.amount < 0 ? 'Money out' : 'Extra money in', amount: x.amount }); }
    for (const p of props.filter((x) => x.old)) {
      if (p.letFrom === m && m > 0 && p.rent) ev({ m, type: 'let', row: p.id, title: `Let ${p.name}`, amount: rentAt(p, m) });
      if (p.sell === m) {
        const fees = p.value * A.sellCost;
        const gain = p.cost == null ? 0 : p.value - fees - p.cost;
        const exempt = p.company || !p.residence ? 0 : Math.max(0, gain) * gainExempt(p.residence, addMonths(`${A.start}-01`, m));
        const due = p.company ? Math.max(0, gain) * A.taxCompany : Math.max(0, gain - exempt - A.gainsAllowance) * A.gainsPersonal;
        const got = p.value - fees - due - p.loan;
        cash += got; parts.costs -= fees + due; props.splice(props.indexOf(p), 1);
        ev({ m, type: 'sell', row: p.id, title: `Sell ${p.name}`, amount: got, tax: due, exempt, taxKnown: p.cost != null });
        continue;
      }
      if (p.refi === m && (p.loan > 0 || route === 'buy')) {
        const most = lend(p.value, rentAt(p, m), R.ltv, cover(p.company), A.stress);
        const more = route === 'buy';
        const loan = more ? Math.max(p.loan, Math.min(most, p.newLoan ?? Math.floor((p.loan + (Math.min(most, comfortable(p, m)) - p.loan) * A.take) / 500) * 500)) : p.loan;
        const fee = more ? loan * A.fee + A.feeFlat : 1500;
        if (loan > 0) {
          const freed = loan - p.loan - fee;
          ev({ m, type: 'refi', row: p.id, id: `refi-${p.id}`, title: more && loan > p.loan ? `Refinance ${p.name}` : `New rate for ${p.name}`, amount: freed, loan, fee, most, was: p.loan, rate });
          p.loan = loan; p.components = null; p.rate = rate; p.fix = null; p.pay = 0; cash += freed; parts.costs -= fee;
        }
      } else if (p.components?.length) {
        for (const c of p.components) if (c.fix === m) {
          c.rate = (c.after ?? A.rate + 0.015) + A.shock;
          if (c.pay && c.term) c.pay = calculateMonthlyPayment(c.loan, c.rate * 100, Math.max(1, c.term - m), 'repayment');
        }
      } else if (p.fix === m && p.loan > 0) { p.rate = (p.after ?? A.rate + 0.015) + A.shock; }
    }
    for (const p of props.filter((x) => !x.old)) {
      if (p.done === m) { const add = p.worth * p.idx - p.value; p.value += add; parts.uplift += add; ev({ m, type: 'let', row: p.id, title: `Let ${p.name.toLowerCase()}`, amount: rentAt(p, m) }); }
      if (p.refi === m) {
        const loan = Math.max(p.loan, lend(p.value, rentAt(p, m), p.ltv, cover(A.company), A.stress)); const fee = loan * A.fee + A.feeFlat; const freed = loan - p.loan - fee;
        if (freed > 0) { cash += freed; parts.costs -= fee; p.loan = loan; p.back = freed; ev({ m, type: 'refi', row: p.id, title: `Refinance ${p.name.toLowerCase()}`, amount: freed, loan, fee }); }
      }
    }
    if ((route === 'buy' || route === 'save') && bought < A.maxBuys) {
      const st = A.steps[bought] || {}; const idx = pow(1 + A.growth, m / 12); const rentIdx = pow(1 + A.rentGrowth, m / 12); const D = derive(A, st);
      const ltv = st.ltv ?? R.ltv; const costs = st.costs ?? A.costs; const own = st.rate != null ? st.rate + A.shock : rate; const wait = st.months || D.months;
      const price = st.price ?? D.price * idx; const works = (st.refurb ?? D.refurb * idx) * (1 + A.overrun);
      const duty = purchaseTax(price, { nation: A.nation }); const legal = st.legal ?? A.legal;
      const loan = Math.floor((price * ltv) / 500) * 500; const need = price - loan + duty + legal + works;
      const pinned = st.month != null;
      const settled = props.reduce((t, p) => t + netRent(p, Math.max(m, p.letFrom)) - interest(p, R.stress), 0) - looseCost - A.overheads;
      const extra = (st.rent ?? D.rent * rentIdx) * (1 - costs) - (loan * (own + R.stress)) / 12;
      const can = m >= 3 && m - last >= gap && cash + funds - A.reserve >= need && (debt() + loan) / (val() + price) <= R.cap + 1e-9 && settled + extra >= 0;
      if (m <= M - 6 && (pinned ? m === Math.max(st.month, last + 1, 0) : can)) {
        const i = bought++; last = m;
        const p = { id: `b${i}`, i, name: `House ${i + 1}`, company: A.company, value: price, worth: (st.after ?? D.after) * (1 - A.lowVal), idx: st.after != null ? 1 : idx, loan, rate: own, costs, ltv, pay: 0,
          rent: st.rent != null ? st.rent / rentIdx : D.rent, letFrom: m + wait, done: m + wait, refi: m + wait + 5, need, spec: D };
        cash -= need; if (cash < A.reserve && funds > 0) { const t = Math.min(funds, A.reserve - cash); funds -= t; cash += t; }
        parts.costs -= duty + legal + works; props.push(p);
        const b = { i, id: p.id, m, months: wait, spec: D, ltv, costs, rate: own - A.shock, price, refurb: works, after: p.worth * p.idx, rent: rentAt(p, m), need, duty, legal, loan, locked: Boolean(st.locked), pinned, shortBy: Math.max(0, A.reserve - cash) };
        buys.push(b); ev({ m, type: 'buy', row: p.id, title: `Buy ${p.name.toLowerCase()}`, amount: -need, buy: b });
      }
    }
    if (m >= 3 && cash > A.reserve) {
      const spare = cash - A.reserve;
      if (route === 'buy' || route === 'save') { // money the next house won't need within two years or so goes into funds
        const keep = bought < A.maxBuys && m < M - 18 ? pow(1 + A.growth, (m + 12) / 12) * (typical.price * (1.05 - R.ltv) + typical.refurb) + A.legal : 0;
        if (spare > keep) { funds += spare - keep; cash -= spare - keep; }
      } else if (route === 'pay') { // the dearest loan first, up to 10% a year, which most lenders allow without a charge
        const p = props.filter((x) => x.loan > 0).sort((a, b) => b.rate - a.rate)[0]; const off = p ? Math.min(spare, p.was * 0.1 / 12, p.loan) : 0;
        if (p) {
          p.loan -= off;
          let left = off;
          for (const c of [...(p.components || [])].sort((a, b) => b.rate - a.rate)) {
            const paid = Math.min(c.loan, left);
            c.loan -= paid;
            left -= paid;
          }
        }
        cash -= off; if (!p) { funds += spare; cash -= spare; }
      } else { funds += spare; cash -= spare; }
    }
    if (m >= 3 && cash < A.reserve - 1 && !short) short = { m, by: A.reserve - cash };
    if (m >= 3) lowest = Math.min(lowest, cash);
    for (const p of props) {
      const settledAt = p.old ? Math.max(3, (p.refi ?? 0) + 1, p.letFrom + 1) : p.refi + 1;
      if (p.snap || m !== settledAt) continue;
      const net = rentAt(p, m) * (1 - p.costs); const profit = net - interest(p); const equity = p.value - p.loan;
      p.snap = { id: p.id, name: p.name, old: Boolean(p.old), spec: p.spec, m, value: p.value, loan: p.loan, equity, rent: rentAt(p, m), profit, left: p.old ? null : p.need - (p.back || 0),
        roe: equity > 0 ? (profit * 12 + p.value * A.growth) / equity : 0, stands: p.loan ? (net * 12) / p.loan : null };
      homes.push(p.snap);
    }
    out.push({ m, net: val() - debt() + cash + funds, income: homesProfit(m) - tax(m) + (Math.max(0, cash) * A.savings + funds * 0.04) / 12, cash, ready: cash + funds, debt: debt(), value: val(), homes: props.length, funds });
  }
  const end = out[out.length - 1];
  return { route, out, events, buys, homes, parts, end, start: out[0], short, lowest, ltv: end.value ? end.debt / end.value : 0 };
}

/**
 * How much of the spare borrowing on your homes to take when you refinance them, for the most of the goal: 0 none, 1 up to
 * where the rent still covers the interest if rates rose. Taking it all can leave too little rent to back the next house.
 */
export function bestTake(input) {
  const A = filled(input); const k = METRIC[A.goal];
  if (!A.homes.some((h) => h.refi != null && h.newLoan == null)) return 1;
  return [1, 0.75, 0.5, 0.25, 0].map((take) => ({ take, end: simulate({ ...A, take }, 'buy').end[k] })).sort((a, b) => b.end - a.end || b.take - a.take)[0].take;
}

/** Every route side by side, and the one that does most for the goal. */
export function compare(input) {
  const A = filled(input); const k = METRIC[A.goal];
  const all = Object.keys(ROUTES).filter((r) => r !== 'pay' || A.homes.some((h) => h.loan > 0)).map((r) => simulate(A, r));
  const best = [...all].sort((a, b) => b.end[k] - a.end[k])[0].route;
  return { all: Object.fromEntries(all.map((r) => [r.route, r])), best };
}

/** One house on its own once it is let and refinanced, to set deals and house types side by side. */
export function single(input, spec) {
  const A = { ...filled(input), homes: [], debts: [], overheads: 0, extras: [], maxBuys: 1, cash: 1e7, steps: { 0: { ...spec, month: 0 } } };
  return simulate(A, 'save', 40).homes.find((h) => h.id === 'b0') || null;
}

export const COLUMNS = [[2, 2], [2, 3], [3, 3], [3, 4], [4, 4]];
/** Every area, size and level of works for house `i`, or for every house when `i` is null, scored on the whole plan. Best first. */
export function options(input, route, i = null) {
  const A = filled(input); const k = METRIC[A.goal]; const base = simulate(A, route).end[k]; const list = [];
  const was = i == null ? {} : A.steps[i] || {};
  const keep = Object.fromEntries(['month', 'locked', 'ltv', 'rate', 'costs', 'legal'].filter((x) => was[x] != null).map((x) => [x, was[x]]));
  for (const area of Object.keys(A.areas)) for (const [beds0, beds] of COLUMNS) for (const level of Object.keys(LEVELS)) {
    const spec = { area, beds0, beds, level };
    const r = simulate(i == null ? { ...A, house: spec } : { ...A, steps: { ...A.steps, [i]: { ...keep, ...spec } } }, route);
    const b = r.buys[i ?? 0]; const h = b && r.homes.find((x) => x.id === b.id);
    if (!h) continue;
    list.push({ spec, d: r.end[k] - base, safe: h.profit > 0 && (h.stands || 1) >= b.rate + A.shock + 0.01 && b.shortBy < 1 && !r.short, need: b.need, home: h });
  }
  return list.sort((a, b) => b.safe - a.safe || b.d - a.d);
}

/** The same plan in good and bad times: prices grow 2 points faster or 2.5 slower, and rates move 0.75 down or 1.5 up. */
export function band(input, route) {
  const A = filled(input);
  const run = (growth, rate) => simulate({ ...A, growth: A.growth + growth, rentGrowth: A.rentGrowth + growth / 2, shock: A.shock + rate }, route);
  return { best: run(0.02, -0.0075), worst: run(-0.025, 0.015) };
}

/** What would hurt the plan most, worst first. */
export function risks(input, route) {
  const A = filled(input); const k = METRIC[A.goal]; const base = simulate(A, route).end[k]; const empties = A.homes.filter((h) => h.empty && h.rent);
  return [
    ['House prices stay flat', { growth: 0 }],
    ['Mortgage rates 2 points higher', { shock: A.shock + 0.02 }],
    ['Houses worth 10% less after works', { lowVal: 0.1 }],
    ['Works cost 30% more', { overrun: 0.3 }],
    ['Homes empty two months a year', { empty: 2 / 12 }],
    ...(empties.length ? [[`${empties.length === 1 ? empties[0].name : 'Empty homes'} let six months later`, { letLate: 6 }]] : []),
  ].map(([name, t]) => ({ name, d: simulate({ ...A, ...t }, route).end[k] - base })).filter((r) => r.d < -50).sort((a, b) => a.d - b.d);
}
