// Profit and loss from the ledger: per property, per entity, per person, and MTD quarters.
// Capital lines (capital_or_revenue = 'capital') never count as profit or loss; they add to the
// property's base cost for capital gains instead.
// This is a working view for you and your accountant, not tax advice.
import { incomeTaxSplit, lookThrough, splitAmount } from './ownership.js';
import { latestSettings } from './settings.js';
import { booksEntities, booksLines } from './freeagentMirror.js';

const round2 = (n) => Math.round(n * 100) / 100;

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
    t.capital += -amount;
    return;
  }
  t.byCategory[line.category] = round2((t.byCategory[line.category] || 0) + amount);
  if (amount >= 0) t.income += amount;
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
    return {
      entity_id: e.id, name: e.name, kind: e.kind, color: e.color, company,
      properties: [...properties.values()].map(finish).sort((a, b) => (a.property_id ? 0 : 1) - (b.property_id ? 0 : 1) || a.name.localeCompare(b.name)),
      totals: finish(total),
      taxSplit: incomeTaxSplit(e, shares.filter((s) => s.entity_id === e.id), to),
      lookThrough: lookThrough(shares.filter((s) => s.entity_id === e.id), to),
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
  return { from, to, entities: byEntity, persons: personList, household, financeCategories: financeCats, unattributed: byEntity.filter((e) => !e.company && !e.taxSplit.length).map((e) => e.name) };
}

/**
 * MTD for Income Tax: each person's quarterly property income and expenses (cumulative, as the
 * updates are), and the qualifying-income check. Qualifying income in one tax year decides
 * whether MTD applies two tax years later (e.g. 2024/25 income over £50,000 -> from April 2026).
 */
export async function mtdPack(db, { startYear }) {
  const settings = await latestSettings(db);
  const thresholds = settings.mtd_thresholds || { 2026: 50000, 2027: 30000, 2028: 20000 };
  const quarters = [];
  for (const q of mtdQuarters(startYear)) {
    const pnl = await profitAndLoss(db, { from: `${startYear}-04-06`, to: q.to });
    quarters.push({ ...q, cumulativeFrom: `${startYear}-04-06`, persons: pnl.persons.map((p) => ({ person_id: p.person_id, name: p.name, income: p.income, expenses: p.expenses, financeCosts: p.financeCosts })) });
  }
  const full = quarters[3].persons;
  const appliesFrom = startYear + 2;
  const threshold = thresholds[appliesFrom] ?? thresholds[Math.max(...Object.keys(thresholds).map(Number).filter((y) => y <= appliesFrom))] ?? null;
  return {
    taxYear: `${startYear}/${String(startYear + 1).slice(2)}`,
    quarters,
    qualifying: full.map((p) => ({
      person_id: p.person_id, name: p.name, propertyIncome: p.income, appliesFromTaxYear: `${appliesFrom}/${String(appliesFrom + 1).slice(2)}`, threshold,
      overThreshold: threshold !== null && p.income > threshold,
      note: 'Property income only. Add any self-employment income: MTD counts both, before expenses.',
    })),
  };
}
