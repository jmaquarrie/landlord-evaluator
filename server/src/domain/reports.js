import { round2 } from '../../../src/lib/finance/payments.js';
// Profit and loss from the ledger: per property, per entity, per person, and MTD quarters.
// Capital lines (capital_or_revenue = 'capital') never count as profit or loss; they add to the
// property's base cost for capital gains instead.
// This is a working view for you and your accountant, not tax advice.
import { incomeTaxSplit, lookThrough, splitAmount } from './ownership.js';
import { latestSettings } from './settings.js';
import { booksEntities, booksLines, booksWhere, isBorrowing, isIncome } from './ledgerPolicy.js';
import { cashPositions } from './capital.js';
import { CAPITAL_SPEND, perPerson } from './networth.js';
import { today } from './ids.js';
import { monthlyRent } from './tenancies.js';

const round1 = (n) => Math.round(n * 10) / 10;

/** UK tax year containing `iso`: 6 April to 5 April. */
export function taxYearOf(iso) {
  const y = Number(iso.slice(0, 4));
  const start = iso.slice(5) >= '04-06' ? y : y - 1;
  return { start: `${start}-04-06`, end: `${start + 1}-04-05`, label: `${start}/${String(start + 1).slice(2)}`, startYear: start };
}

/** MTD quarterly update periods for a tax year (standard quarters). */
export function mtdQuarters(startYear) {
  const y = startYear;
  return [
    { q: 1, from: `${y}-04-06`, to: `${y}-07-05` },
    { q: 2, from: `${y}-07-06`, to: `${y}-10-05` },
    { q: 3, from: `${y}-10-06`, to: `${y + 1}-01-05` },
    { q: 4, from: `${y + 1}-01-06`, to: `${y + 1}-04-05` },
  ];
}

function emptyTotals() {
  return { income: 0, expenses: 0, financeCosts: 0, profit: 0, capital: 0, byCategory: {} };
}

function add(t, line, financeCats) {
  const amount = Number(line.amount);
  if (line.capital_or_revenue === 'capital') {
    if (!isBorrowing(line)) t.capital += -amount;
    return;
  }
  t.byCategory[line.category] = round2((t.byCategory[line.category] || 0) + amount);
  // A refund of a cost lowers that cost, as FreeAgent shows it.
  if (isIncome(line)) t.income += amount;
  else if (financeCats.includes(line.category)) t.financeCosts += -amount;
  else t.expenses += -amount;
}

function finish(t) {
  for (const k of ['income', 'expenses', 'financeCosts', 'capital']) t[k] = round2(t[k]);
  // Profit before finance costs. For individuals, finance costs get a 20% tax credit (Section 24)
  // instead of being deducted; companies deduct them.
  t.profitBeforeFinance = round2(t.income - t.expenses);
  t.profit = round2(t.income - t.expenses - t.financeCosts);
  return t;
}

/**
 * @param {object} db
 * @param {{from: string, to: string, entityIds?: string[]|null}} range
 */
export async function profitAndLoss(db, { from, to, entityIds = null }) {
  const settings = await latestSettings(db, to);
  const financeCats = settings.pnl?.financeCategories || ['Mortgage interest'];
  const entities = (await db.query('SELECT * FROM entities ORDER BY name')).rows.filter((e) => !entityIds || entityIds.includes(e.id));
  const ids = entities.map((e) => e.id);
  // Entities connected to FreeAgent report from their books only (no double counting with
  // statement or hand-made lines).
  const lines = ids.length ? booksLines((await db.query(
    'SELECT * FROM ledger_lines WHERE date >= $1 AND date <= $2 AND entity_id = ANY($3) ORDER BY date',
    [from, to, ids],
  )).rows, await booksEntities(db)) : [];
  const props = new Map((await db.query('SELECT id, name FROM properties')).rows.map((p) => [p.id, p.name]));
  const shares = (await db.query('SELECT * FROM entity_shares')).rows;
  const people = new Map((await db.query('SELECT id, name FROM people')).rows.map((p) => [p.id, p.name]));

  const byEntity = entities.map((e) => {
    const mine = lines.filter((l) => l.entity_id === e.id);
    const properties = new Map();
    const total = emptyTotals();
    for (const l of mine) {
      const key = l.property_id || '';
      if (!properties.has(key)) properties.set(key, { property_id: l.property_id, name: l.property_id ? props.get(l.property_id) || 'Property' : 'Not tied to a property', ...emptyTotals() });
      add(properties.get(key), l, financeCats);
      add(total, l, financeCats);
    }
    const company = e.kind === 'ltd_company';
    // Shares are often first recorded after the period being reported. Use those, and say so,
    // rather than leaving the people blank.
    const mineShares = shares.filter((s) => s.entity_id === e.id);
    const first = mineShares.map((s) => s.effective_from).sort()[0];
    const shareDay = first > to ? first : to;
    return {
      entity_id: e.id, name: e.name, kind: e.kind, color: e.color, company,
      properties: [...properties.values()].map(finish).sort((a, b) => (a.property_id ? 0 : 1) - (b.property_id ? 0 : 1) || a.name.localeCompare(b.name)),
      totals: finish(total),
      taxSplit: incomeTaxSplit(e, mineShares, shareDay),
      lookThrough: lookThrough(mineShares, shareDay),
      sharesFrom: shareDay === to ? null : shareDay,
    };
  });

  // Each person's share of personally taxed property profits (companies are taxed in the company).
  const persons = new Map();
  const person = (id) => {
    if (!persons.has(id)) persons.set(id, { person_id: id, name: people.get(id) || 'Unknown', income: 0, expenses: 0, financeCosts: 0, companyProfitShare: 0, entities: [] });
    return persons.get(id);
  };
  for (const e of byEntity) {
    if (e.company) {
      for (const s of e.lookThrough) {
        const p = person(s.person_id);
        p.companyProfitShare += e.totals.profit * s.share;
        p.entities.push({ entity_id: e.entity_id, name: e.name, share: s.share, basis: 'company (taxed in the company)' });
      }
      continue;
    }
    if (!e.taxSplit.length) continue;
    const parts = {};
    for (const k of ['income', 'expenses', 'financeCosts']) parts[k] = splitAmount(e.totals[k], e.taxSplit);
    e.taxSplit.forEach((s, i) => {
      const p = person(s.person_id);
      for (const k of ['income', 'expenses', 'financeCosts']) p[k] += parts[k][i].amount;
      p.entities.push({ entity_id: e.entity_id, name: e.name, share: s.share, basis: s.basis });
    });
  }
  const personList = [...persons.values()].map((p) => ({
    ...p,
    income: round2(p.income), expenses: round2(p.expenses), financeCosts: round2(p.financeCosts),
    profitBeforeFinance: round2(p.income - p.expenses),
    financeCostCredit: round2(p.financeCosts * 0.2),
    companyProfitShare: round2(p.companyProfitShare),
  })).sort((a, b) => a.name.localeCompare(b.name));

  const household = finish(byEntity.reduce((t, e) => {
    for (const k of ['income', 'expenses', 'financeCosts', 'capital']) t[k] += e.totals[k];
    return t;
  }, emptyTotals()));
  const breakdown = {};
  for (const split of ['month','quarter']) {
    const periods = new Map();
    const bucket = day => {
      if (split === 'month') return day.slice(0,7);
      const year = taxYearOf(day);
      return year.label + ' Q' + mtdQuarters(year.startYear).find(q=>day<=q.to).q;
    };
    periods.set(bucket(from),emptyTotals());
    for (const ym of listMonths(from.slice(0,7), to.slice(0,7))) {
      // Include both sides of the 6th when a UK tax quarter starts.
      for (const day of [ym+'-01',ym+'-06']) {
        if (day>=from && day<=to) periods.set(bucket(day),emptyTotals());
      }
    }
    for (const line of lines) add(periods.get(bucket(String(line.date).slice(0,10))),line,financeCats);
    breakdown[split] = [...periods].map(([label,t])=>({label,...finish(t)}));
  }
  return { from, to, breakdown, entities: byEntity, persons: personList, household, financeCategories: financeCats, unattributed: byEntity.filter((e) => !e.company && !e.taxSplit.length).map((e) => e.name) };
}

/**
 * MTD for Income Tax: each person's quarterly property income and expenses (cumulative, as the
 * updates are), and the qualifying-income check. Qualifying income in one tax year decides
 * whether MTD applies two tax years later (e.g. 2024/25 income over £50,000 -> from April 2026).
 */
export async function mtdPack(db, { startYear, asOfToday = today() }) {
  const settings = await latestSettings(db);
  const thresholds = settings.mtd_thresholds || { 2026: 50000, 2027: 30000, 2028: 20000 };
  const quarters = [];
  const people = new Map();
  let last = null;
  for (const q of mtdQuarters(startYear)) {
    const started = q.from <= asOfToday;
    const pnl = started || !last ? await profitAndLoss(db, { from: `${startYear}-04-06`, to: q.to }) : null;
    if (pnl) last = pnl;
    // Company profit is taxed in the company, so it isn't part of anyone's MTD figures.
    const persons = !started ? [] : pnl.persons.filter((p) => p.entities.some((e) => !/^company/.test(e.basis || '')))
      .map((p) => ({ person_id: p.person_id, name: p.name, income: p.income, expenses: p.expenses, financeCosts: p.financeCosts, shares: p.entities.filter((e) => !/^company/.test(e.basis || '')).map((e) => ({ name: e.name, share: e.share })) }));
    for (const p of persons) people.set(p.person_id, p);
    quarters.push({ ...q, cumulativeFrom: `${startYear}-04-06`, started, persons });
  }
  const appliesFrom = startYear + 2;
  const threshold = thresholds[appliesFrom] ?? thresholds[Math.max(...Object.keys(thresholds).map(Number).filter((y) => y <= appliesFrom))] ?? null;
  return {
    taxYear: `${startYear}/${String(startYear + 1).slice(2)}`,
    quarters,
    noShares: last.unattributed,
    companies: last.entities.filter((e) => e.company).map((e) => e.name),
    sharesFrom: last.entities.filter((e) => !e.company && e.sharesFrom).map((e) => ({ name: e.name, from: e.sharesFrom })),
    qualifying: [...people.values()].map((p) => ({
      person_id: p.person_id, name: p.name, propertyIncome: p.income, shares: p.shares, appliesFromTaxYear: `${appliesFrom}/${String(appliesFrom + 1).slice(2)}`, threshold,
      overThreshold: threshold !== null && p.income > threshold,
      note: 'Property income only. Add any self-employment income: MTD counts both, before expenses.',
    })),
  };
}

function fiscalPeriods({ from, to, startYear, granularity, asOfToday }) {
  const ty = taxYearOf(from);
  const y = startYear ?? ty.startYear;
  const periodMeta = (key, label, pFrom, pTo) => {
    const isFuture = pFrom > asOfToday;
    const isCurrent = pFrom <= asOfToday && pTo > asOfToday;
    const asAt = isCurrent ? asOfToday : pTo;
    return { key, label, from: pFrom, to: pTo, asAt, isFuture, isCurrent };
  };
  if (granularity === 'quarter') {
    return mtdQuarters(y).map((q) => {
      const endLabel = `${q.to.slice(8)}/${q.to.slice(5, 7)}`;
      const isCurrent = q.from <= asOfToday && q.to > asOfToday;
      return periodMeta(`Q${q.q}`, isCurrent ? `Q${q.q} (to date)` : `Q${q.q} (${endLabel})`, q.from, q.to);
    });
  }
  if (granularity === 'month') {
    return Array.from({ length: 12 }, (_, i) => {
      const mStart = new Date(Date.UTC(y, 3 + i, 1));
      const ym = mStart.toISOString().slice(0, 7);
      const pFrom = i === 0 ? from : `${ym}-01`;
      const lastDay = new Date(Date.UTC(mStart.getUTCFullYear(), mStart.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      const pTo = i === 11 ? to : lastDay;
      const monLabel = mStart.toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
      const isCurrent = pFrom <= asOfToday && pTo > asOfToday;
      return periodMeta(ym, isCurrent ? `${monLabel}*` : monLabel, pFrom, pTo);
    });
  }
  return [periodMeta('full', ty.label, from, to)];
}

/**
 * Balance sheet for a UK fiscal year, supporting Full year, Split by quarter, or Split by month.
 * Assets: property valuations/cost and cash balances; Liabilities: loans/mortgages; Net equity.
 */
export async function balanceSheet(db, { from, to, startYear = null, granularity = 'full', entityIds = null, asOfToday = today() }) {
  const ty = taxYearOf(from);
  const periods = fiscalPeriods({ from, to, startYear: startYear ?? ty.startYear, granularity, asOfToday });
  const entities = (await db.query('SELECT * FROM entities WHERE archived_at IS NULL ORDER BY name')).rows
    .filter((e) => !entityIds || entityIds.includes(e.id));
  const ids = entities.map((e) => e.id);

  if (!ids.length) {
    return {
      taxYear: ty.label, from, to, granularity, asAt: periods.filter((p) => !p.isFuture).at(-1)?.asAt || asOfToday,
      periods: periods.map((p) => ({
        ...p,
        assets: { propertyValue: 0, propertyCost: 0, cash: 0, cashKnown: true, total: 0 },
        liabilities: { mortgages: 0, otherLoans: 0, total: 0 },
        equity: { net: 0, revaluation: 0 },
      })),
      entities: [], persons: [], unvalued: [], missingCash: [],
    };
  }

  const properties = (await db.query("SELECT * FROM properties WHERE entity_id = ANY($1) AND status <> 'sold' ORDER BY name", [ids])).rows;
  const pids = properties.map((p) => p.id);
  const valuations = pids.length
    ? (await db.query('SELECT * FROM valuations WHERE property_id = ANY($1) ORDER BY property_id, valued_on DESC', [pids])).rows
    : [];
  const loans = (await db.query('SELECT * FROM loans WHERE entity_id = ANY($1) ORDER BY lender, product', [ids])).rows;
  const positions = await cashPositions(db, entities);
  const bankAccounts = (await db.query(
    'SELECT id, entity_id, name, currency, current_balance, updated_at::date AS on_date FROM bank_accounts WHERE entity_id = ANY($1) ORDER BY name',
    [ids],
  )).rows;
  const connected = await booksEntities(db);
  const asAtDates = [...new Set(periods.filter((p) => !p.isFuture).map((p) => p.asAt))];
  const refDates = new Map(entities.map((e) => [e.id, positions.get(e.id)?.cashOn || asOfToday]));
  const deltaPairs = [];
  for (const e of entities) {
    const refDate = refDates.get(e.id);
    for (const asAt of asAtDates) {
      if (asAt < refDate) deltaPairs.push({ entityId: e.id, asAt, refDate });
    }
  }
  const pIds = deltaPairs.map((p) => p.entityId);
  const pAt = deltaPairs.map((p) => p.asAt);
  const pRef = deltaPairs.map((p) => p.refDate);

  const [capAgg, bankTxAgg, ledgerDeltaAgg] = await Promise.all([
    asAtDates.length
      ? db.query(
        `SELECT l.property_id, d.as_at::text AS as_at, COALESCE(SUM(-l.amount), 0)::float8 AS cap_spend
         FROM ledger_lines l
         JOIN unnest($2::date[]) AS d(as_at) ON l.date <= d.as_at
         LEFT JOIN properties p ON p.id = l.property_id
         WHERE l.entity_id = ANY($1) AND ${CAPITAL_SPEND} AND ${booksWhere('l')}
         GROUP BY l.property_id, d.as_at`,
        [ids, asAtDates],
      ).then((r) => r.rows)
      : Promise.resolve([]),
    deltaPairs.length
      ? db.query(
        `SELECT p.entity_id, p.as_at::text AS as_at, COALESCE(SUM(t.amount), 0)::float8 AS delta
         FROM unnest($1::text[], $2::date[], $3::date[]) AS p(entity_id, as_at, ref_date)
         LEFT JOIN bank_transactions t
           ON t.entity_id = p.entity_id AND t.dated_on > p.as_at AND t.dated_on <= p.ref_date
         GROUP BY p.entity_id, p.as_at`,
        [pIds, pAt, pRef],
      ).then((r) => r.rows)
      : Promise.resolve([]),
    deltaPairs.length
      ? db.query(
        `SELECT p.entity_id, p.as_at::text AS as_at, COALESCE(SUM(l.amount), 0)::float8 AS delta
         FROM unnest($1::text[], $2::date[], $3::date[]) AS p(entity_id, as_at, ref_date)
         LEFT JOIN ledger_lines l
           ON l.entity_id = p.entity_id AND l.date > p.as_at AND l.date <= p.ref_date AND ${booksWhere('l')}
         GROUP BY p.entity_id, p.as_at`,
        [pIds, pAt, pRef],
      ).then((r) => r.rows)
      : Promise.resolve([]),
  ]);
  const capByKey = new Map(capAgg.map((r) => [`${r.property_id}|${r.as_at}`, Number(r.cap_spend) || 0]));
  const bankDeltaByKey = new Map(bankTxAgg.map((r) => [`${r.entity_id}|${r.as_at}`, Number(r.delta) || 0]));
  const ledgerDeltaByKey = new Map(ledgerDeltaAgg.map((r) => [`${r.entity_id}|${r.as_at}`, Number(r.delta) || 0]));
  const bankEntityIds = new Set(bankAccounts.map((b) => b.entity_id));

  const entitySnap = (e, at) => {
    const mine = properties.filter((p) => p.entity_id === e.id && (!p.acquired_on || p.acquired_on <= at));
    const propDetails = mine.map((p) => {
      const v = valuations.find((x) => x.property_id === p.id && x.valued_on <= at);
      const value = v ? Number(v.amount) : p.purchase_price != null ? Number(p.purchase_price) : null;
      const capSpend = capByKey.get(`${p.id}|${at}`) || 0;
      const cost = p.purchase_price != null ? round2(Number(p.purchase_price) + (Number(p.purchase_costs) || 0) + capSpend) : null;
      const debt = round2(
        loans
          .filter((l) => l.property_id === p.id && (!l.term_end || l.term_end >= at))
          .reduce((s, l) => s + (Number(l.balance) || 0), 0),
      );
      return {
        property_id: p.id, name: p.name, value, cost,
        valueSource: v ? (v.source || 'valuation') : value != null ? 'purchase price' : null,
        valuedOn: v?.valued_on || (value != null ? p.acquired_on : null),
        debt, equity: value != null ? round2(value - debt) : null,
        ltv: value ? round1((debt / value) * 100) : null, gain: value != null && cost != null ? round2(value - cost) : null,
      };
    });
    const propertyValue = round2(propDetails.reduce((s, p) => s + (p.value || 0), 0));
    const propertyCost = round2(propDetails.reduce((s, p) => s + (p.cost ?? p.value ?? 0), 0));
    const revaluation = round2(propDetails.reduce((s, p) => s + (p.value != null && p.cost != null ? p.value - p.cost : 0), 0));
    const mortgages = round2(propDetails.reduce((s, p) => s + p.debt, 0));
    const otherLoans = round2(
      loans
        .filter((l) => l.entity_id === e.id && !l.property_id && (!l.term_end || l.term_end >= at))
        .reduce((s, l) => s + (Number(l.balance) || 0), 0),
    );
    const pos = positions.get(e.id);
    let cash = 0;
    const cashKnown = pos.cash != null;
    if (cashKnown) {
      const refDate = pos.cashOn || asOfToday;
      if (at >= refDate) {
        cash = pos.cash;
      } else if (connected.has(e.id) || bankEntityIds.has(e.id)) {
        const delta = bankDeltaByKey.get(`${e.id}|${at}`) || 0;
        cash = round2(pos.cash - delta);
      } else {
        const delta = ledgerDeltaByKey.get(`${e.id}|${at}`) || 0;
        cash = round2(pos.cash - delta);
      }
    }
    const assetsTotal = round2(propertyValue + cash);
    const liabilitiesTotal = round2(mortgages + otherLoans);
    return {
      propDetails,
      assets: { propertyValue, propertyCost, cash, cashKnown, total: assetsTotal },
      liabilities: { mortgages, otherLoans, total: liabilitiesTotal },
      equity: { net: round2(assetsTotal - liabilitiesTotal), revaluation },
    };
  };

  const shares = (await db.query('SELECT * FROM entity_shares WHERE entity_id = ANY($1)', [ids])).rows;
  const people = new Map((await db.query('SELECT id, name FROM people')).rows.map((p) => [p.id, p.name]));

  const refAsAt = periods.filter((p) => !p.isFuture).at(-1)?.asAt || periods[0]?.asAt || asOfToday;

  const entityRows = entities.map((e) => {
    const pos = positions.get(e.id);
    const ePeriods = periods.map((p) => {
      if (p.isFuture) return { ...p, assets: null, liabilities: null, equity: null };
      const snap = entitySnap(e, p.asAt);
      return { ...p, assets: snap.assets, liabilities: snap.liabilities, equity: snap.equity };
    });
    const refSnap = entitySnap(e, refAsAt);
    const activeLoans = loans
      .filter((l) => l.entity_id === e.id && (!l.term_end || l.term_end >= refAsAt))
      .map((l) => ({
        id: l.id, lender: l.lender, product: l.product, property_id: l.property_id,
        property_name: properties.find((p) => p.id === l.property_id)?.name || null,
        balance: Number(l.balance) || 0, rate: l.rate != null ? Number(l.rate) : null,
        repayment_type: l.repayment_type || 'interest_only', fixed_until: l.fixed_until,
      }));
    return {
      entity_id: e.id, name: e.name, kind: e.kind, color: e.color,
      cashKnown: pos.cash != null, cashSource: pos.cashSource, cashMissing: pos.cashMissing,
      periods: ePeriods,
      properties: refSnap.propDetails,
      loans: activeLoans,
      bankAccounts: bankAccounts.filter((b) => b.entity_id === e.id).map((b) => ({ id: b.id, name: b.name, currency: b.currency, current_balance: b.current_balance != null ? Number(b.current_balance) : null })),
    };
  });

  const periodTotals = periods.map((p, idx) => {
    if (p.isFuture) return { ...p, assets: null, liabilities: null, equity: null };
    const acc = {
      assets: { propertyValue: 0, propertyCost: 0, cash: 0, cashKnown: true, total: 0 },
      liabilities: { mortgages: 0, otherLoans: 0, total: 0 },
      equity: { net: 0, revaluation: 0 },
    };
    for (const e of entityRows) {
      const ep = e.periods[idx];
      if (!ep.assets.cashKnown) acc.assets.cashKnown = false;
      acc.assets.propertyValue += ep.assets.propertyValue;
      acc.assets.propertyCost += ep.assets.propertyCost;
      acc.assets.cash += ep.assets.cash;
      acc.assets.total += ep.assets.total;
      acc.liabilities.mortgages += ep.liabilities.mortgages;
      acc.liabilities.otherLoans += ep.liabilities.otherLoans;
      acc.liabilities.total += ep.liabilities.total;
      acc.equity.net += ep.equity.net;
      acc.equity.revaluation += ep.equity.revaluation;
    }
    for (const g of [acc.assets, acc.liabilities, acc.equity]) {
      for (const k of Object.keys(g)) if (typeof g[k] === 'number') g[k] = round2(g[k]);
    }
    return { ...p, ...acc };
  });

  const persons = perPerson(entityRows.map((e) => ({
    entity_id: e.entity_id, name: e.name, equity: e.periods.filter((p) => p.equity).at(-1)?.equity.net ?? 0,
    owners: lookThrough(shares.filter((s) => s.entity_id === e.entity_id), refAsAt),
  })), people);

  return {
    taxYear: ty.label,
    from,
    to,
    granularity,
    asAt: refAsAt,
    periods: periodTotals,
    entities: entityRows,
    persons,
    unvalued: entityRows.flatMap((e) => e.properties.filter((p) => p.value == null).map((p) => p.name)),
    missingCash: entityRows.filter((e) => !e.cashKnown).map((e) => e.name),
  };
}

function listMonths(startYm, endYm) {
  if (!startYm || !endYm || startYm > endYm) return [];
  const out = [];
  const [sy, sm] = startYm.split('-').map(Number);
  const [ey, em] = endYm.split('-').map(Number);
  let y = sy;
  let m = sm;
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

function prevMonthYm(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * Vacancy report from gaps in rental income (ledger / FreeAgent books) compared to active periods and expected rent.
 */
export async function vacancyReport(db, { from, to, entityIds = null, asOfToday = today() }) {
  const entities = (await db.query('SELECT id, name, kind, color FROM entities WHERE archived_at IS NULL ORDER BY name')).rows
    .filter((e) => !entityIds || entityIds.includes(e.id));
  const ids = entities.map((e) => e.id);
  const empty = {
    from, to, evaluatedTo: null,
    totals: { properties: 0, activeMonths: 0, occupiedMonths: 0, voidMonths: 0, occupancyRate: null, estimatedLostRent: 0, rentCollected: 0 },
    properties: [],
  };
  if (!ids.length || from > asOfToday) return empty;

  const evalEnd = to <= asOfToday ? to : asOfToday;
  const fromYm = from.slice(0, 7);
  const todayYm = asOfToday.slice(0, 7);
  const endYm = to <= asOfToday
    ? to.slice(0, 7)
    : (fromYm === todayYm || asOfToday.slice(8) >= '28' ? todayYm : prevMonthYm(todayYm));
  if (endYm < fromYm) return empty;

  const properties = (await db.query("SELECT id, entity_id, name, status, acquired_on FROM properties WHERE entity_id = ANY($1) AND status <> 'sold' ORDER BY name", [ids])).rows;
  if (!properties.length) return { ...empty, evaluatedTo: evalEnd };
  const pids = properties.map((p) => p.id);

  const connected = await booksEntities(db);
  const lookbackStart = `${Number(from.slice(0, 4)) - 1}${from.slice(4)}`;
  const allLines = booksLines(
    (await db.query(
      'SELECT entity_id, property_id, date, amount, category, capital_or_revenue, source, flow FROM ledger_lines WHERE entity_id = ANY($1) AND (property_id = ANY($2) OR property_id IS NULL) AND date >= $3 AND date <= $4 ORDER BY date',
      [ids, pids, lookbackStart, evalEnd],
    )).rows,
    connected,
  );
  const incomeCats = new Set(
    (await db.query("SELECT entity_id, description FROM freeagent_categories WHERE entity_id = ANY($1) AND kind = 'income'", [ids])).rows
      .map((r) => `${r.entity_id}:${r.description}`),
  );
  const tenancies = (await db.query('SELECT * FROM tenancies WHERE property_id = ANY($1) ORDER BY start_on DESC', [pids])).rows;
  const entityMap = new Map(entities.map((e) => [e.id, e]));

  const isRentLine = (l) => l.property_id
    && l.capital_or_revenue !== 'capital'
    && Number(l.amount) > 0
    && (l.flow === 'income' || l.category === 'Invoice receipts' || /\brent/i.test(l.category || '') || incomeCats.has(`${l.entity_id}:${l.category}`));

  const rows = properties.map((p) => {
    const ent = entityMap.get(p.entity_id) || {};
    const propTenancies = tenancies.filter((t) => t.property_id === p.id);
    const propRentLines = allLines.filter((l) => l.property_id === p.id && isRentLine(l));
    const inPeriodLines = propRentLines.filter((l) => l.date >= from && l.date <= evalEnd);

    const rentByMonth = new Map();
    for (const l of inPeriodLines) {
      const ym = String(l.date).slice(0, 7);
      rentByMonth.set(ym, round2((rentByMonth.get(ym) || 0) + Number(l.amount)));
    }
    const rentCollected = round2([...rentByMonth.values()].reduce((s, n) => s + n, 0));

    // Expected monthly rent: active/most-recent tenancy rent, else historical monthly average from rent ledger lines.
    const activeTenancy = propTenancies.find((t) => t.status !== 'ended' && monthlyRent(t) > 0)
      || propTenancies.find((t) => monthlyRent(t) > 0);
    let expectedMonthlyRent = activeTenancy ? monthlyRent(activeTenancy) : null;
    let rentSource = expectedMonthlyRent != null ? 'tenancy' : null;
    if (expectedMonthlyRent == null && propRentLines.length) {
      const histByMonth = new Map();
      for (const l of propRentLines) {
        const ym = String(l.date).slice(0, 7);
        histByMonth.set(ym, (histByMonth.get(ym) || 0) + Number(l.amount));
      }
      const vals = [...histByMonth.values()].filter((v) => v > 0).sort((a, b) => a - b);
      if (vals.length) {
        expectedMonthlyRent = round2(vals[Math.floor(vals.length / 2)]);
        rentSource = 'ledger';
      }
    }

    const acquiredYm = p.acquired_on ? p.acquired_on.slice(0, 7) : fromYm;
    let startYm = acquiredYm > fromYm ? acquiredYm : fromYm;
    const earliestTenancyYm = propTenancies
      .map((t) => t.start_on?.slice(0, 7))
      .filter(Boolean)
      .sort()[0];
    const earliestRentYm = propRentLines.map((l) => String(l.date).slice(0, 7)).sort()[0];
    if (earliestTenancyYm && earliestTenancyYm > startYm && (!earliestRentYm || earliestRentYm >= earliestTenancyYm)) {
      startYm = earliestTenancyYm;
    }

    // This month only counts as empty once it is nearly over, but counts as let as soon as rent arrives.
    const lastYm = todayYm > endYm && rentByMonth.get(todayYm) > 0 ? todayYm : endYm;
    let note = null;
    let months = [];
    if (p.status === 'refurb' && !propTenancies.length && !propRentLines.length) {
      note = 'In refurbishment (not yet let)';
    } else if (startYm <= lastYm) {
      months = listMonths(startYm, lastYm);
    }

    const voidMonthLabels = months.filter((ym) => !(rentByMonth.get(ym) > 0));
    const activeMonths = months.length;
    const voidMonths = voidMonthLabels.length;
    const occupiedMonths = activeMonths - voidMonths;
    const occupancyRate = activeMonths ? round1((occupiedMonths / activeMonths) * 100) : null;
    const estimatedLostRent = expectedMonthlyRent != null ? round2(voidMonths * expectedMonthlyRent) : null;

    return {
      property_id: p.id,
      entity_id: p.entity_id,
      entity_name: ent.name || '',
      entity_color: ent.color || null,
      name: p.name,
      status: p.status,
      expectedMonthlyRent,
      rentSource,
      activeMonths,
      occupiedMonths,
      voidMonths,
      voidMonthLabels,
      occupancyRate,
      estimatedLostRent,
      rentCollected,
      note,
    };
  });

  const totals = rows.reduce(
    (t, r) => ({
      properties: t.properties + 1,
      activeMonths: t.activeMonths + r.activeMonths,
      occupiedMonths: t.occupiedMonths + r.occupiedMonths,
      voidMonths: t.voidMonths + r.voidMonths,
      estimatedLostRent: round2(t.estimatedLostRent + (r.estimatedLostRent || 0)),
      rentCollected: round2(t.rentCollected + r.rentCollected),
    }),
    { properties: 0, activeMonths: 0, occupiedMonths: 0, voidMonths: 0, estimatedLostRent: 0, rentCollected: 0 },
  );
  totals.occupancyRate = totals.activeMonths ? round1((totals.occupiedMonths / totals.activeMonths) * 100) : null;

  // Income in FreeAgent with no property on it can't count towards anyone's rent. Say so.
  const untied = round2(allLines.filter((l) => !l.property_id && l.date >= from && l.date <= evalEnd && l.capital_or_revenue !== 'capital' && isIncome(l)).reduce((s, l) => s + Number(l.amount), 0));
  return { from, to, evaluatedTo: evalEnd, totals, untied, properties: rows };
}

