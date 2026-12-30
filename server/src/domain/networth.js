import { round2 } from '../../../src/lib/finance/payments.js';
// Value, debt, equity and capital gains base cost per property, entity, person and household.
// Value = latest valuation on or before the date, else the purchase price.
// Base cost = purchase price + purchase costs + capital spend in the ledger. For a home its owners lived in,
// `residence` says who and when, and part of the gain is exempt (not tax advice: other reliefs, part disposals and transfers between entities need an accountant).
import { cashPositions } from './capital.js';
import { booksWhere } from './ledgerPolicy.js';
import { lookThrough } from './ownership.js';
import { latestSettings } from './settings.js';
import { gainExempt, ownersExempt } from '../../../src/lib/finance/capitalGains.js';
import { currentEstimatedBalance } from '../../../src/lib/finance/amortisation.js';

// Money that left the bank to buy it is the purchase price, which is on the record already.
export const AFTER_PURCHASE = '(p.acquired_on IS NULL OR p.purchase_price IS NULL OR l.date > p.acquired_on)';
// What was spent on a property since, leaving out money borrowed or paid back (isBorrowing, as SQL).
export const CAPITAL_SPEND = `l.capital_or_revenue = 'capital' AND COALESCE(l.category, '') !~* '\\m(loan|mortgage)s?\\M' AND ${AFTER_PURCHASE}`;

/** Each person's part of what their entities are worth. `rows` have `owners` (lookThrough) and `equity`; `people` is id to name. */
export function perPerson(rows, people) {
  const persons = new Map();
  for (const e of rows) {
    for (const o of e.owners) {
      if (!persons.has(o.person_id)) persons.set(o.person_id, { person_id: o.person_id, name: people.get(o.person_id) || 'Unknown', equity: 0, parts: [] });
      const p = persons.get(o.person_id);
      p.equity += e.equity * o.share;
      p.parts.push({ entity_id: e.entity_id, name: e.name, share: o.share, equity: round2(e.equity * o.share) });
    }
  }
  return [...persons.values()].map((p) => ({ ...p, equity: round2(p.equity) })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The value of each property on a date: its latest valuation, else what was paid. `properties` need id and purchase_price. */
export async function valuesOn(db, properties, at) {
  const ids = properties.map((p) => p.id);
  const vals = ids.length ? (await db.query(
    'SELECT DISTINCT ON (property_id) * FROM valuations WHERE property_id = ANY($1) AND valued_on <= $2 ORDER BY property_id, valued_on DESC',
    [ids, at],
  )).rows : [];
  return new Map(properties.map((p) => {
    const valuation = vals.find((v) => v.property_id === p.id);
    return [p.id, { valuation, value: valuation ? Number(valuation.amount) : p.purchase_price != null ? Number(p.purchase_price) : null }];
  }));
}

export async function netWorth(db, { at, entityIds = null }) {
  const entities = (await db.query('SELECT * FROM entities WHERE archived_at IS NULL ORDER BY name')).rows
    .filter((e) => !entityIds || entityIds.includes(e.id));
  const ids = entities.map((e) => e.id);
  if (!ids.length) return { at, entities: [], persons: [], household: { value: 0, debt: 0, cash: 0, equity: 0 } };
  const properties = (await db.query("SELECT * FROM properties WHERE entity_id = ANY($1) AND status <> 'sold' ORDER BY name", [ids])).rows;
  const pids = properties.map((p) => p.id);
  const values = await valuesOn(db, properties, at);
  const loans = (await db.query('SELECT * FROM loans WHERE entity_id = ANY($1)', [ids])).rows;
  const capital = pids.length ? (await db.query(
    `SELECT l.property_id, sum(-l.amount) AS spend FROM ledger_lines l JOIN properties p ON p.id = l.property_id
      WHERE l.property_id = ANY($1) AND l.date <= $2 AND ${CAPITAL_SPEND} AND ${booksWhere('l')} GROUP BY l.property_id`,
    [pids, at],
  )).rows : [];
  const positions = await cashPositions(db, entities);
  const shares = (await db.query('SELECT * FROM entity_shares WHERE entity_id = ANY($1)', [ids])).rows;
  const people = new Map((await db.query('SELECT id, name FROM people')).rows.map((p) => [p.id, p.name]));
  const livedIn = pids.length ? (await db.query('SELECT property_id, person_id, moved_in, moved_out FROM lived_in_periods WHERE property_id = ANY($1) ORDER BY moved_in', [pids])).rows : [];
  const finalMonths = livedIn.length ? Number((await latestSettings(db, at)).sell_vs_hold?.cgtFinalMonths ?? 9) : 9;
  // Who lived in it and when, for a home people own themselves. A company never lived anywhere.
  const residenceOf = (p) => {
    const stays = livedIn.filter((l) => l.property_id === p.id);
    if (!stays.length || !p.acquired_on || ['ltd_company', 'llp'].includes(entities.find((e) => e.id === p.entity_id).kind)) return null;
    const owners = lookThrough(shares.filter((s) => s.entity_id === p.entity_id), at);
    return { ownedFrom: p.acquired_on, finalMonths, owners: (owners.length ? owners : [{ person_id: null, share: 1 }]).map((o) => ({
      ...o, stays: stays.filter((l) => !l.person_id || l.person_id === o.person_id).map((l) => ({ from: l.moved_in, to: l.moved_out })),
    })) };
  };

  const propRows = properties.map((p) => {
    const { valuation: v, value } = values.get(p.id);
    const pLoans = loans.filter((l) => l.property_id === p.id);
    const debt = pLoans.reduce((t, l) => t + (Number(l.balance) || 0), 0);
    const estChecks = pLoans.map((l) => currentEstimatedBalance(l, at));
    const estimatedDebt = estChecks.reduce((t, c) => t + c.balance, 0);
    const debtKnown = pLoans.every((l) => l.balance != null);
    const debtIsEstimate = estChecks.some((c) => c.isEstimate);
    const capitalSpend = Number(capital.find((c) => c.property_id === p.id)?.spend) || 0;
    const baseCost = p.purchase_price != null ? round2(Number(p.purchase_price) + (Number(p.purchase_costs) || 0) + capitalSpend) : null;
    const gain = value != null && baseCost != null ? round2(value - baseCost) : null;
    const residence = residenceOf(p);
    const exemptPart = residence ? gainExempt(residence, at) : 0;
    const exemptGain = gain > 0 ? Math.round(gain * exemptPart) : 0;
    return {
      property_id: p.id, entity_id: p.entity_id, name: p.name,
      value, valuedOn: v?.valued_on || (value != null ? p.acquired_on : null), valueSource: v ? v.source : value != null ? 'purchase price' : null,
      debtKnown, debt: round2(debt), estimatedDebt: round2(estimatedDebt), debtIsEstimate,
      equity: value != null && debtKnown ? round2(value - debt) : null,
      estimatedEquity: value != null && debtKnown ? round2(value - estimatedDebt) : null,
      ltv: value && debtKnown ? Math.round((debt / value) * 1000) / 10 : null,
      baseCost, capitalSpend: round2(capitalSpend),
      gain, residence, exemptPercent: Math.round(exemptPart * 1000) / 10, exemptGain, taxableGain: gain == null ? null : round2(gain - exemptGain),
      exemptByOwner: residence ? ownersExempt(residence, at).map((o) => ({ person_id: o.person_id, percent: Math.round(o.exempt * 1000) / 10 })) : [],
    };
  });

  const entityRows = entities.map((e) => {
    const mine = propRows.filter((p) => p.entity_id === e.id);
    const value = mine.reduce((t, p) => t + (p.value || 0), 0);
    const propertyDebt = mine.reduce((t, p) => t + p.debt, 0);
    const estPropertyDebt = mine.reduce((t, p) => t + p.estimatedDebt, 0);
    const otherDebt = loans.filter((l) => l.entity_id === e.id && !l.property_id).reduce((t, l) => t + (Number(l.balance) || 0), 0);
    const position = positions.get(e.id);
    const cash = position.cash ?? 0;
    const debt = propertyDebt + otherDebt;
    const estimatedDebt = estPropertyDebt + otherDebt;
    const debtIsEstimate = mine.some((p) => p.debtIsEstimate);
    return {
      entity_id: e.id, name: e.name, kind: e.kind, color: e.color,
      cashKnown: position.cash != null, cashSource: position.cashSource, cashOn: position.cashOn, cashMissing: position.cashMissing,
      properties: mine, value: round2(value), debt: round2(debt), estimatedDebt: round2(estimatedDebt), debtIsEstimate,
      cash: round2(cash), equity: round2(value - debt + cash), estimatedEquity: round2(value - estimatedDebt + cash),
      ltv: value && mine.every((p) => p.value != null && p.debtKnown) ? Math.round((propertyDebt / value) * 1000) / 10 : null,
      unvalued: mine.filter((p) => p.value == null).map((p) => p.name),
      owners: lookThrough(shares.filter((s) => s.entity_id === e.id), at),
    };
  });

  const persons = perPerson(entityRows, people);
  const household = entityRows.reduce((t, e) => ({ value: t.value + e.value, debt: t.debt + e.debt, cash: t.cash + e.cash, equity: t.equity + e.equity }), { value: 0, debt: 0, cash: 0, equity: 0 });
  for (const k of Object.keys(household)) household[k] = round2(household[k]);
  household.ltv = household.value && propRows.every((p) => p.value != null && p.debtKnown) ? Math.round(((household.debt) / household.value) * 1000) / 10 : null;
  return {
    at,
    entities: entityRows,
    persons,
    household,
  };
}
