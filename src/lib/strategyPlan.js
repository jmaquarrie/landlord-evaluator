// The strategy planner's plan: what you changed, laid over what your records say. Only your changes are kept, so a new
// valuation or loan shows up in the plan by itself. The sums are in finance/planner.js.
import { BEDS, DEFAULTS, HOUSE, LEVELS, RISK, ROUTES, bestTake, derive, monthIndex } from './finance/planner.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const YEARS = [5, 10, 15, 20];
export const MOST_AREAS = 12;
export const GOALS = { net: { word: 'net worth', title: 'Net worth', key: 'net' }, income: { word: 'monthly income', title: 'Income a month', key: 'income' }, cash: { word: 'cash to hand', title: 'Cash and funds', key: 'ready' } };

// ----- Words -----
const at = (start, m) => { const n = Number(start.slice(0, 4)) * 12 + Number(start.slice(5, 7)) - 1 + m; return [Math.floor(n / 12), ((n % 12) + 12) % 12]; };
export const when = (start, m) => { const [y, i] = at(start, m); return `${MON[i]} ${y}`; };
export const longWhen = (start, m) => { const [y, i] = at(start, m); return `${LONG[i]} ${y}`; };
export const isoMonth = (start, m) => { const [y, i] = at(start, m); return `${y}-${String(i + 1).padStart(2, '0')}`; };
export const pounds = (n) => `${Math.round(n) < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`;
/** A figure as exact as an estimate deserves. */
export const about = (n) => { const a = Math.abs(n); const s = n < 0 ? '−' : ''; return a >= 999500 ? `${s}£${(a / 1e6).toFixed(2)}m` : a >= 1e5 ? `${s}£${Math.round(a / 1e3)}k` : pounds(Math.round(n / 100) * 100); };
export const percent = (n, d = 1) => `${+(n * 100).toFixed(d)}%`;
export const monthly = (n) => pounds(Math.round(n / 5) * 5);
export const difference = (n, key) => (key === 'income' ? `${pounds(Math.abs(Math.round(n / 5) * 5))} a month ${n < 0 ? 'less' : 'more'}` : `${about(Math.abs(n))} ${n < 0 ? 'less' : 'more'}`);
export const bedWords = (s) => (s.beds > s.beds0 ? `${s.beds0} bed made into ${s.beds}` : `${s.beds} bed`);
export const describe = (A, s) => `${bedWords(s)}${s.area ? ` in ${(A.areas[s.area]?.name || s.area).split(',')[0]}` : ''}, ${LEVELS[s.level].name.toLowerCase()} works`;

/** "fy3 7aa" or "FY3" as "FY3", or null. */
export function areaCode(text) {
  const t = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const full = t.match(/^([A-Z]{1,2}\d[A-Z\d]?)\d[A-Z]{2}$/);
  const code = full ? full[1] : t;
  return /^[A-Z]{1,2}\d[A-Z\d]?$/.test(code) ? code : null;
}

// ----- The plan -----
export const newPlan = (start) => ({ start, own: {}, homes: {}, steps: {}, extras: [], house: null, areas: null, route: null });
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** A plan kept earlier, moved on to this month and safe to use whatever is missing from it. */
export function openPlan(saved, start) {
  const p = obj(saved);
  const plan = { ...newPlan(start), own: { ...obj(p.own) }, homes: structuredClone(obj(p.homes)), steps: structuredClone(obj(p.steps)), extras: Array.isArray(p.extras) ? structuredClone(p.extras) : [],
    house: p.house ? { ...p.house } : null, areas: p.areas && Object.keys(obj(p.areas)).length ? structuredClone(p.areas) : null, route: ROUTES[p.route] ? p.route : null };
  if (plan.own.until <= Number(start.slice(0, 4))) delete plan.own.until;
  const passed = /^\d{4}-\d{2}$/.test(p.start || '') ? monthIndex(p.start, start) : 0;
  if (passed > 0) {
    plan.extras = plan.extras.map((x) => ({ ...x, month: x.month - passed })).filter((x) => x.month >= 0);
    for (const st of Object.values(plan.steps)) if (st.month != null) st.month = Math.max(0, st.month - passed);
    for (const h of Object.values(plan.homes)) for (const k of ['letFrom', 'refi', 'sell']) if (h[k] > 0) h[k] = Math.max(0, h[k] - passed);
  }
  return plan;
}

// From July on, "ten years" runs to the end of the tenth year after this one.
const lastYear = (start, years) => Number(start.slice(0, 4)) + years - (Number(start.slice(5, 7)) <= 6 ? 1 : 0);
export const targetYears = (start) => YEARS.map((n) => lastYear(start, n));
export const areasOf = (plan, records) => plan.areas || Object.fromEntries((records.startAreas || []).filter((k) => records.knownAreas[k]).map((k) => [k, records.knownAreas[k]]));

/** A home from the records with your changes over it, and its dates as months from the start. */
function homeInput(h, own = {}, start) {
  const fix = h.fixedUntil ? monthIndex(start, h.fixedUntil) : null;
  const empty = own.letFrom != null ? own.letFrom > 0 : h.empty;
  const loan = own.loan ?? h.loan;
  return {
    ...h, components: own.loan != null || own.rate != null ? null : h.components?.map((c) => ({
      ...c, fix: c.fixedUntil ? monthIndex(start, c.fixedUntil) : null,
    })),
    value: own.value ?? h.value, rent: own.rent ?? h.rent, loan, rate: own.rate ?? h.rate, fix: fix != null && fix >= 0 ? fix : null, empty,
    letFrom: own.letFrom ?? (h.empty ? 1 : 0),
    // By itself a home is refinanced when its fixed rate ends. "Never" is -1.
    refi: own.refi != null ? (own.refi < 0 ? null : own.refi) : loan > 0 && fix != null && fix >= 0 ? fix : null,
    newLoan: own.newLoan ?? null, sell: own.sell ?? null,
  };
}

/** The typical house, from your areas and what your own similar home there rents for. Says where each figure came from. */
function typicalHouse(records, areas) {
  const codes = Object.keys(areas);
  const mine = records.homes.filter((h) => areas[h.area]);
  const area = mine.map((h) => h.area).sort((a, b) => mine.filter((h) => h.area === b).length - mine.filter((h) => h.area === a).length)[0] || codes[0];
  const base = areas[area] ? { price: areas[area].price, rent: areas[area].rent } : DEFAULTS.base;
  const like = mine.find((h) => h.area === area && h.beds === 2 && h.rent > 0 && !h.empty);
  const after = Math.round((base.price * 1.045) / 1000) * 1000;
  return { area, base, after, refurb: DEFAULTS.refurb, price: Math.max(1000, after - 2 * DEFAULTS.refurb), rent: like ? like.rent : Math.round((base.rent * 0.91) / 5) * 5, rentFrom: like?.name || null };
}

/** Everything finance/planner.js needs. */
export function planInput(plan, records) {
  const start = records.start;
  const known = areasOf({ areas: null }, records);
  const areas = areasOf(plan, records);
  const typical = typicalHouse(records, Object.keys(known).length ? { ...areas, ...known } : areas); // steady when you remove or edit an area
  const { rentFrom, area, ...figures } = typical;
  const buyer = records.owners.find((o) => o.id === plan.own.buyer) || records.owners.find((o) => o.company) || records.owners[0] || null;
  const house = { ...HOUSE, area: areas[area] ? area : Object.keys(areas)[0], ...(plan.house || {}) };
  const A = {
    ...DEFAULTS, ...records.defaults, ...figures, until: lastYear(start, 10), cash: Math.max(0, records.cash?.total || 0), overheads: records.overheads || 0, ...plan.own,
    start, areas, house, buyer: buyer?.id || null, company: buyer ? buyer.company : true, homes: records.homes.map((h) => homeInput(h, plan.homes[h.id], start)), debts: records.debts || [], steps: plan.steps, extras: plan.extras,
    rentFrom, typicalArea: area,
  };
  return { ...A, take: bestTake(A) };
}

// ----- Changing it -----
const within = (lo, hi) => (v) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined; };
const oneOf = (set) => (v) => (Object.hasOwn(set, v) ? v : undefined);
const whole = (lo, hi) => (v) => { const n = within(lo, hi)(v); return n === undefined ? undefined : Math.round(n); };
const gbp = whole(0, 1e8);
const rateOf = within(0, 0.25);
/** What may be set, and between which limits. Used for typing and for what the AI suggests. */
export const SETTABLE = {
  cash: gbp, monthly: whole(-1e6, 1e6), reserve: gbp, until: whole(2026, 2080), goal: oneOf(GOALS), risk: oneOf(RISK), growth: within(-0.1, 0.15), rentGrowth: within(-0.1, 0.15), rate: rateOf, funds: within(-0.1, 0.2), savings: rateOf,
  costs: within(0, 0.9), price: gbp, refurb: gbp, after: gbp, rent: gbp, legal: gbp, extraRoom: gbp, gap: whole(1, 60), maxBuys: whole(0, 99), overheads: gbp, shock: within(-0.05, 0.1),
  taxOn: (v) => Boolean(v), taxCompany: within(0, 0.5), taxPersonal: within(0, 0.5), buyer: (v) => (typeof v === 'string' ? v : undefined),
};
export const HOME_SETTABLE = { value: gbp, rent: gbp, loan: gbp, rate: rateOf, newLoan: gbp, letFrom: whole(0, 60), refi: whole(-1, 600), sell: (v) => (v === null ? null : whole(0, 600)(v)) };
export const STEP_SETTABLE = { price: gbp, refurb: gbp, after: gbp, rent: gbp, legal: gbp, ltv: within(0, 0.8), rate: rateOf, costs: within(0, 0.9), months: whole(1, 24), month: whole(0, 600) };

/** A new kind of house brings its own suggested figures, so typed ones go; the date, the lock and the mortgage stay. */
export function setSpec(plan, i, spec) {
  const was = plan.steps[i] || {};
  const keep = Object.fromEntries(['month', 'locked', 'ltv', 'rate', 'costs', 'legal'].filter((k) => was[k] != null).map((k) => [k, was[k]]));
  plan.steps[i] = { ...keep, area: spec.area, beds0: spec.beds0, beds: spec.beds, level: spec.level };
}
/** Every house from here on is this kind. Dates you chose stay. */
export function setEveryHouse(plan, spec) {
  plan.house = { area: spec.area, beds0: spec.beds0, beds: spec.beds, level: spec.level };
  for (const [i, st] of Object.entries(plan.steps)) { if (st.month != null) plan.steps[i] = { month: st.month, ...(st.locked && { locked: true }) }; else delete plan.steps[i]; }
}
export function addArea(plan, records, code, area) { plan.areas = { ...areasOf(plan, records), [code]: area }; }
/** Takes an area off. Houses planned there move to the first one left. Returns how many moved, or null when it is the last. */
export function removeArea(plan, records, code) {
  const areas = { ...areasOf(plan, records) }; delete areas[code];
  const to = Object.keys(areas)[0];
  if (!to) return null;
  plan.areas = areas;
  let moved = 0;
  if (plan.house?.area === code) { plan.house = { ...plan.house, area: to }; moved++; }
  for (const [i, st] of Object.entries(plan.steps)) if (st.area === code && !st.deal) { setSpec(plan, i, { ...HOUSE, ...st, area: to }); moved++; }
  return { to, moved };
}

const kindOf = (c, areas) => {
  const spec = { area: areaCode(c.area), beds0: Number(c.beds0 ?? c.beds), beds: Number(c.beds ?? c.beds0), level: c.level || 'std' };
  return areas[spec.area] && BEDS[spec.beds0] && BEDS[spec.beds] && spec.beds >= spec.beds0 && LEVELS[spec.level] ? spec : null;
};
/**
 * Applies changes the AI, or a sentence, suggested. Anything not on the list, or outside its limits, is left out.
 * { plan, done: ['Cash £20,000'] }. Months are given as YYYY-MM.
 */
export function applyChanges(plan, changes, records) {
  const next = structuredClone(plan); const done = []; const { start } = records;
  const say = (key, v) => (['cash', 'monthly', 'reserve', 'price', 'refurb', 'after', 'rent', 'legal', 'extraRoom', 'value', 'loan', 'newLoan', 'overheads'].includes(key) ? pounds(v) : ['growth', 'rentGrowth', 'rate', 'funds', 'savings', 'costs', 'taxCompany', 'taxPersonal', 'ltv', 'shock'].includes(key) ? percent(v, 2) : GOALS[v]?.word || String(v));
  const monthOf = (v) => (/^\d{4}-\d{2}$/.test(v || '') ? monthIndex(start, v) : undefined);
  for (const c of (Array.isArray(changes) ? changes : []).slice(0, 12)) {
    if (!c || typeof c !== 'object') continue;
    const areas = areasOf(next, records);
    if (c.type === 'set' && Object.hasOwn(SETTABLE, c.key)) {
      const v = SETTABLE[c.key](c.value);
      if (v === undefined || (c.key === 'buyer' && !records.owners.some((o) => o.id === v)) || (c.key === 'until' && v <= Number(start.slice(0, 4)))) continue;
      next.own[c.key] = v; done.push(`${LABELS[c.key] || c.key}: ${c.key === 'buyer' ? records.owners.find((o) => o.id === v).name : c.key === 'taxOn' ? (v ? 'on' : 'off') : say(c.key, v)}`);
    } else if (c.type === 'extra') {
      const month = monthOf(c.month); const amount = Math.round(Number(c.amount));
      if (!(month >= 0) || month > 600 || !amount || Math.abs(amount) > 1e8 || next.extras.length >= 20) continue;
      next.extras.push({ month, amount }); done.push(`${amount < 0 ? 'Take out' : 'Add'} ${pounds(Math.abs(amount))} in ${when(start, month)}`);
    } else if (c.type === 'home') {
      const home = records.homes.find((h) => h.id === c.id);
      if (!home || !Object.hasOwn(HOME_SETTABLE, c.key)) continue;
      const dated = ['letFrom', 'refi', 'sell'].includes(c.key);
      const v = HOME_SETTABLE[c.key](dated ? monthOf(c.value) : c.value);
      if (v === undefined) continue;
      next.homes[home.id] = { ...next.homes[home.id], [c.key]: v }; done.push(`${home.name}, ${HOME_LABELS[c.key]}: ${dated ? when(start, v) : say(c.key, v)}`);
    } else if (c.type === 'house') {
      const spec = kindOf(c, areas);
      if (!spec) continue;
      const i = Number.isInteger(c.number) && c.number >= 1 && c.number <= 99 ? c.number - 1 : null;
      if (i == null) setEveryHouse(next, spec); else setSpec(next, i, spec);
      done.push(`${i == null ? 'Every house' : `House ${i + 1}`}: ${describe({ areas }, spec)}`);
    } else if (c.type === 'move' && Number.isInteger(c.number) && c.number >= 1 && c.number <= 99) {
      const month = monthOf(c.month);
      if (!(month >= 0)) continue;
      next.steps[c.number - 1] = { ...next.steps[c.number - 1], month }; done.push(`House ${c.number} in ${when(start, month)}`);
    } else if (c.type === 'area') {
      const code = areaCode(c.code); const area = records.knownAreas[code];
      if (!area || areas[code] || Object.keys(areas).length >= MOST_AREAS) continue;
      addArea(next, records, code, area); done.push(`Look in ${area.name}`);
    } else if (c.type === 'route' && ROUTES[c.route]) { next.route = c.route; done.push(ROUTES[c.route].name); }
  }
  return { plan: next, done };
}
export const LABELS = {
  cash: 'Cash you have', monthly: 'Added each month', reserve: 'Always keep back', goal: 'Goal', until: 'Until the end of', risk: 'Caution', price: 'Price', refurb: 'Works', after: 'Worth after works', rent: 'Rent a month', legal: 'Legal and survey fees', extraRoom: 'Cost of an extra bedroom',
  gap: 'Months between houses', maxBuys: 'Most houses to buy', rate: 'New mortgage rate', growth: 'House prices, a year', rentGrowth: 'Rents, a year', funds: 'Funds return, a year', savings: 'Savings interest, a year', costs: 'Rent lost to running costs', overheads: 'Company costs a month', shock: 'Rates higher by',
  taxOn: 'Take tax off', taxCompany: 'Company tax', taxPersonal: 'Your tax on rent', buyer: 'Who buys',
};
export const HOME_LABELS = { value: 'value', rent: 'rent', loan: 'loan', rate: 'rate', newLoan: 'new loan', letFrom: 'let from', refi: 'refinance', sell: 'sell' };

/** The few sentences it can follow with no AI set up. Changes for applyChanges, or null. */
export function readSentence(text, records) {
  const t = String(text).toLowerCase().replace(/,/g, ''); const { start } = records;
  const money = t.match(/£?\s*(\d+(?:\.\d+)?)\s*(k\b)?/); const n = money ? Number(money[1]) * (money[2] ? 1000 : 1) : 0;
  const mon = LONG.findIndex((x) => new RegExp(`\\b(${x.toLowerCase()}|${x.slice(0, 3).toLowerCase()})\\b`).test(t)); const year = Number(t.match(/\b(20[2-9]\d)\b/)?.[1]) || null;
  const home = records.homes.find((h) => h.name.toLowerCase().split(/[^a-z0-9]+/).some((w) => w.length > 3 && !['street', 'road', 'avenue', 'lane', 'close', 'drive', 'house'].includes(w) && t.includes(w)));
  if (/\bsell\b/.test(t) && home) return [{ type: 'home', id: home.id, key: 'sell', value: home.fixedUntil && monthIndex(start, home.fixedUntil) >= 0 ? home.fixedUntil.slice(0, 7) : isoMonth(start, 3) }];
  if (/\brates?\b/.test(t) && n > 0 && n <= 10 && /(rise|higher|up|increase)/.test(t)) return [{ type: 'set', key: 'shock', value: n / 100 }];
  const code = t.match(/\b[a-z]{1,2}\d[a-z\d]?\b/)?.[0];
  if (code && /(add|include|look|area)/.test(t) && records.knownAreas[areaCode(code)]) return [{ type: 'area', code }];
  if (n >= 10 && /(month|\/mo|salary)/.test(t) && mon < 0) return [{ type: 'set', key: 'monthly', value: n }];
  if (n >= 100 && mon >= 0) {
    let y = year || Number(start.slice(0, 4)); const iso = () => `${y}-${String(mon + 1).padStart(2, '0')}`;
    if (!year && monthIndex(start, iso()) < 0) y++;
    return [{ type: 'extra', month: iso(), amount: /(spend|spent|cost|pay out|need)/.test(t) ? -n : n }];
  }
  if (/(careful|safer|slower|cautious)/.test(t)) return [{ type: 'set', key: 'risk', value: 'careful' }];
  if (/(bold|faster|aggressive)/.test(t)) return [{ type: 'set', key: 'risk', value: 'bold' }];
  return null;
}

/** The kind of house a deal is, with the deal's own figures where it has them. null when neither it nor its area says enough. */
export function dealSpec(A, d) {
  const beds = Math.min(4, Math.max(1, Math.round(d.beds || 2)));
  const own = Object.fromEntries(['refurb', 'after', 'rent'].filter((k) => d[k] > 0).map((k) => [k, d[k]]));
  if (!(d.price > 0) || (!A.areas[d.area] && !(own.after && own.rent))) return null;
  return { area: d.area, beds0: beds, beds, level: 'std', price: d.price, ...own, deal: d.id };
}
/** The most a deal is worth paying: what a house like it should cost, or its own value less the works and what they should add. */
export function mostToPay(A, spec) {
  if (spec.after != null) { const works = spec.refurb ?? derive(A, { ...spec }).refurb; return Math.round((spec.after - works * (A.refurb > 0 ? (A.after - A.price) / A.refurb : 1)) / 100) * 100; }
  return derive(A, { area: spec.area, beds0: spec.beds0, beds: spec.beds, level: spec.level }).price;
}

/** What to do first: { title, body, cost, tone, tasks, home }. */
export function nextMove(A, R) {
  const { start } = A; const buy = R.buys[0]; const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const refi = R.events.filter((e) => e.id?.startsWith('refi-') && e.m <= 12)[0]; const sale = R.events.find((e) => e.type === 'sell' && e.m <= 12);
  const empty = A.homes.find((h) => h.empty && h.sell == null);
  const home = (id) => A.homes.find((h) => h.id === id);
  if (sale) return { title: `Get ${home(sale.row).name} valued and ready to sell`, body: `Selling in ${when(start, sale.m)} would leave about ${about(sale.amount)} after the loan, fees${sale.taxKnown ? ' and tax' : ''}.${sale.taxKnown ? '' : ' No purchase price is on record, so tax is not counted.'}`, home: sale.row, tasks: ['Get two or three valuations', 'Check any charge for repaying the loan early', 'Work out the tax with your accountant'] };
  if (refi) {
    const h = home(refi.row); const first = empty?.id === h.id; const extra = Math.round((refi.was * ((h.after ?? A.rate + 0.015) - refi.rate)) / 12);
    return { title: `${first ? `Let ${h.name}, then ${R.route === 'buy' ? 'refinance it' : 'fix a new rate'}` : `${R.route === 'buy' ? 'Refinance' : 'Fix a new rate for'} ${h.name}`} by ${refi.m === h.fix && h.fixedUntil ? day(h.fixedUntil) : longWhen(start, refi.m)}`,
      body: `${refi.amount > 500 ? `It frees about ${about(refi.amount)} after fees${buy && buy.m >= refi.m ? `, towards house 1 in ${when(start, buy.m)}` : ''}.` : 'It keeps the payments down when the current rate ends.'}${first ? ' Lenders look at the rent, so an empty home comes first.' : ''}`,
      cost: extra > 0 && refi.m === h.fix ? `Leaving it costs about ${pounds(extra)} a month more once the fix ends${h.after == null ? ', if the rate goes up as I have assumed' : ''}.` : null, home: h.id,
      tasks: [...(first ? ['Find a tenant'] : []), 'Get a valuation', 'Compare mortgages with a broker', 'Apply for the new mortgage'] };
  }
  if (empty) return { title: `Let ${empty.name}`, body: empty.rent ? `It would bring in about ${pounds(empty.rent)} a month, and the plan counts on it from ${when(start, empty.letFrom)}.` : 'No rent is on record, so the plan counts nothing for it yet. Press it on the roadmap to add one.', home: empty.id, tasks: ['Agree the rent', 'Check the certificates', 'Find a tenant'] };
  if (buy) return { title: `Get ready to buy house 1 in ${longWhen(start, buy.m)}`, body: `A ${describe(A, buy.spec)}. You need about ${about(buy.need)} above the ${about(A.reserve)} you keep back.`, home: null, tasks: ['Get a mortgage agreed in principle', 'Shortlist houses that fit', 'Get quotes for the works'] };
  if (R.route === 'buy' || R.route === 'save') return { title: 'Build up the cash for a first house', body: `On these figures there isn’t enough above the ${about(A.reserve)} you keep back to buy by ${A.until}. Adding more each month, or keeping less back, brings it closer.`, home: null, tasks: [] };
  return { title: R.route === 'pay' ? 'Set up overpayments on your dearest loan' : 'Set up a monthly payment into funds', body: `Everything above the ${about(A.reserve)} you keep back goes ${R.route === 'pay' ? 'off the loan, up to 10% a year, which most lenders allow without a charge' : 'into funds each month'}.`, home: null, tasks: [] };
}

/** What the plan is taking on trust, to put right before relying on it: [{ text, home }]. */
export function worthChecking(records, plan) {
  const out = [];
  const own = (id, key) => plan.homes[id]?.[key] != null;
  if (records.cash.missing.length && plan.own.cash == null) out.push({ text: `No cash balance is on record for ${records.cash.missing.join(' and ')}, so ${records.cash.known.length ? 'only the rest is counted' : 'the plan starts with none'}.`, panel: 'set' });
  for (const h of records.homes) {
    if (!h.value && !own(h.id, 'value')) out.push({ text: `${h.name} has no value on record.`, home: h.id });
    else if (h.valueSource === 'purchase price' && !own(h.id, 'value')) out.push({ text: `${h.name} has no valuation, so the price paid is used.`, home: h.id });
    if (h.empty && !own(h.id, 'letFrom')) out.push({ text: h.rent || own(h.id, 'rent') ? `${h.name} is empty. The plan assumes it is let next month.` : `${h.name} is empty with no past rent on record.`, home: h.id });
    if (!h.loan && !own(h.id, 'loan')) out.push({ text: `${h.name} has no loan on record. Check that is right.`, home: h.id });
    else if (h.loan && h.rate == null && !own(h.id, 'rate')) out.push({ text: `The loan on ${h.name} has no rate, so the new mortgage rate is used.`, home: h.id });
  }
  return out;
}

/** The plan on screen in words and figures, for the AI. Every figure it may quote is here, already worked out. */
export function askFacts(A, records, { C, R, B, why, move, checks }) {
  const { start } = A; const goal = GOALS[A.goal];
  const line = (r) => ({ route: r.route, name: ROUTES[r.route].name, netWorth: about(r.end.net), incomeAMonth: monthly(r.end.income), cashAndFunds: about(r.end.ready), borrowed: about(r.end.debt), homes: r.end.homes });
  return {
    today: longWhen(start, 0), month: start, goal: goal.word, until: A.until, caution: A.risk,
    settings: { cash: pounds(A.cash), addedEachMonth: pounds(A.monthly), keptBack: pounds(A.reserve), newMortgageRate: percent(A.rate, 2), housePriceGrowth: percent(A.growth, 2), rentGrowth: percent(A.rentGrowth, 2), funds: percent(A.funds, 2), runningCosts: percent(A.costs, 0), monthsBetweenHouses: A.gap || RISK[A.risk].gap, taxTakenOff: A.taxOn, extraMoney: A.extras.map((x) => ({ month: when(start, x.month), amount: pounds(x.amount) })) },
    typicalHouse: { price: pounds(A.price), works: pounds(A.refurb), worthAfter: pounds(A.after), rent: pounds(A.rent) }, everyHouse: { ...A.house },
    homesOwned: A.homes.map((h) => ({ id: h.id, name: h.name, owner: h.owner, value: pounds(h.value), rent: pounds(h.rent), empty: Boolean(h.empty), loan: pounds(h.loan), rate: h.loan ? percent(h.rate ?? A.rate, 2) : null, fixEnds: h.fixedUntil ? when(start, monthIndex(start, h.fixedUntil)) : null, refinance: h.refi == null ? null : when(start, h.refi), sell: h.sell == null ? null : when(start, h.sell), returnAYear: percent(R.homes.find((x) => x.id === h.id)?.roe || 0) })),
    showing: line(R), routes: Object.values(C.all).map(line), best: C.best, now: { netWorth: about(R.start.net), incomeAMonth: monthly(R.start.income) }, worstCase: about(B.worst.end[goal.key]), bestCase: about(B.best.end[goal.key]),
    housesToBuy: R.buys.slice(0, 8).map((b) => ({ number: b.i + 1, when: when(start, b.m), month: isoMonth(start, b.m), what: describe(A, b.spec), price: pounds(b.price), works: pounds(b.refurb), cashNeeded: pounds(b.need), rent: monthly(b.rent) })), housesInAll: R.buys.length,
    biggestRisks: why.slice(0, 4).map((r) => ({ risk: r.name, change: difference(r.d, goal.key) })), doNext: move.title, toCheck: checks.map((c) => c.text),
    areas: Object.entries(A.areas).map(([code, a]) => ({ code, name: a.name, price: pounds(a.price), rent: pounds(a.rent) })), knownAreas: Object.keys(records.knownAreas).filter((k) => !A.areas[k]),
    deals: (records.deals || []).slice(0, 12).map((d) => ({ name: d.name, area: d.area, beds: d.beds, asking: pounds(d.price), stage: d.stage })),
  };
}

/** An answer with no AI, for the questions people start with. Words, or null. */
export function plainAnswer(text, A, { C, R, B, why }) {
  const t = String(text).toLowerCase(); const { key, word } = GOALS[A.goal]; const { start } = A;
  if (/\b(why|explain)\b/.test(t)) {
    const next = Object.values(C.all).filter((x) => x.route !== R.route).sort((a, b) => b.end[key] - a.end[key])[0];
    return `${ROUTES[R.route].name} leaves you ${difference(R.end[key] - next.end[key], key)} by ${A.until} than ${ROUTES[next.route].name.toLowerCase()}. ${R.buys[0] ? `It reaches house 1 in ${when(start, R.buys[0].m)}, and each house helps pay for the next. ` : ''}You would owe ${about(R.end.debt)} by the end against ${about(next.end.debt)}. If prices barely grow and rates rise, it ends with ${about(B.worst.end[key])} in ${word}.`;
  }
  if (/(risk|go wrong|break|worst)/.test(t) && why[0]) return `The biggest one is this: ${why[0].name.toLowerCase()}. That would leave you ${difference(why[0].d, key)} by ${A.until}.`;
  return null;
}
