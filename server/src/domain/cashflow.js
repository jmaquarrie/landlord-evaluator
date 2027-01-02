import { round2, repayment } from '../../../src/lib/finance/payments.js';
// Cashflow forecast and stress test per entity, month by month.
// Money in: rent from tenancies. Money out: agent fee, maintenance allowance, compliance allowance,
// mortgage payments (rate moves to the revert rate after a fix ends), insurance on renewal, licence fees when due.
// Tax is not included. Pure maths in `forecast`; `forecastFor` loads the data.
import { cashPositions } from './capital.js';
import { monthlyRent } from './tenancies.js';
import { today } from './ids.js';
import { valuesOn } from './networth.js';
import { latestSettings } from './settings.js';
import { ownerReserve } from '../../../src/lib/reserves.js';
import { licenceCost } from '../../../src/lib/areaRules.js';
import { certificateCounts } from './certificates.js';

/** First day of each of the next `months` months after `fromIso`. */
export function monthStarts(fromIso, months) {
  const d = new Date(`${fromIso.slice(0, 7)}-01T00:00:00Z`);
  const out = [];
  for (let i = 1; i <= months; i++) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1));
    out.push(m.toISOString().slice(0, 10));
  }
  return out;
}
const monthEnd = (iso) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** Monthly mortgage payment for a loan in a month, given a rate shock in percentage points. */
export function loanPayment(loan, month, { rateRisePoints = 0, stressFixed = false } = {}) {
  const balance = Number(loan.balance) || 0;
  if (!balance) return 0;
  if (loan.term_end && loan.term_end < month) return 0;
  const fixed = loan.fixed_until && month <= loan.fixed_until;
  const base = fixed ? Number(loan.rate) : Number(loan.revert_rate ?? loan.rate);
  const rate = (base || 0) + (fixed && !stressFixed ? 0 : rateRisePoints);
  const r = rate / 100 / 12;
  if (loan.repayment_type !== 'repayment') return round2(balance * r);
  if (loan.monthly_payment && !rateRisePoints && fixed) return Number(loan.monthly_payment);
  const monthsLeft = loan.term_end
    ? Math.max(1, (Number(loan.term_end.slice(0, 4)) - Number(month.slice(0, 4))) * 12 + Number(loan.term_end.slice(5, 7)) - Number(month.slice(5, 7)))
    : 300;
  return round2(repayment(balance, r, monthsLeft));
}

/**
 * @param {object} input { from, months, startCash, reserveTarget, properties, tenancies, loans, insurance, cfg, stress }
 * stress: { rateRisePoints, voidMonthsPerProperty, rentDropPercent, bigRepairGbp, stressFixed } or null for the base case
 */
export function forecast({ from, months = 12, startCash = 0, reserveTarget = 0, properties = [], tenancies = [], loans = [], insurance = [], licences = [], cfg = {}, agentFeePercent = 0, stress = null }) {
  const s = stress || {};
  const feeRate = (agentFeePercent / 100) * (cfg.agentFeeVat ? 1.2 : 1);
  const maint = (Number(cfg.maintenancePercentOfRent) || 0) / 100;
  const complianceMonthly = (Number(cfg.compliancePerPropertyGbp) || 0) / 12;
  const voidShare = Math.min(1, (Number(s.voidMonthsPerProperty) || 0) / 12);
  const rentFactor = (1 - (Number(s.rentDropPercent) || 0) / 100) * (1 - voidShare);
  let cash = Number(startCash) || 0;
  const rows = monthStarts(from, months).map((m, i) => {
    const end = monthEnd(m);
    let rent = 0;
    for (const t of tenancies) {
      if (t.status === 'ended' || (t.start_on && t.start_on > end) || (t.ended_on && t.ended_on < m)) continue;
      rent += monthlyRent(t) || 0;
    }
    rent *= rentFactor;
    const agentFees = rent * feeRate;
    const maintenance = rent * maint;
    const compliance = complianceMonthly * properties.length;
    const mortgage = loans.reduce((t, l) => t + loanPayment(l, m, s), 0);
    const ins = insurance.reduce((t, p) => t + (p.renews_on && p.renews_on.slice(5, 7) === m.slice(5, 7) ? Number(p.premium) || 0 : 0), 0);
    // A fee already due is taken in the first month.
    const licence = licences.reduce((t, l) => t + (l.payOn && (l.payOn.slice(0, 7) === m.slice(0, 7) || (i === 0 && l.payOn < m)) ? l.next : 0), 0);
    const repair = i === 2 ? Number(s.bigRepairGbp) || 0 : 0;
    const out = agentFees + maintenance + compliance + mortgage + ins + licence + repair;
    const net = rent - out;
    cash += net;
    return {
      month: m, rent: round2(rent), agentFees: round2(agentFees), maintenance: round2(maintenance), compliance: round2(compliance),
      mortgage: round2(mortgage), insurance: round2(ins), licence: round2(licence), repair: round2(repair), out: round2(out), net: round2(net), cash: round2(cash),
      belowReserve: cash < reserveTarget, negative: cash < 0,
    };
  });
  const totals = rows.reduce((t, r) => ({ rent: t.rent + r.rent, out: t.out + r.out, net: t.net + r.net }), { rent: 0, out: 0, net: 0 });
  return {
    rows,
    totals: { rent: round2(totals.rent), out: round2(totals.out), net: round2(totals.net) },
    lowestCash: round2(Math.min(Number(startCash) || 0, ...rows.map((r) => r.cash))),
    firstBelowReserve: rows.find((r) => r.belowReserve)?.month || null,
    firstNegative: rows.find((r) => r.negative)?.month || null,
  };
}

/** Load an entity's data and run the base case and the stress case. */
export async function forecastFor(db, entityId, options = {}) {
  return (await forecastsFor(db, [entityId], options))[0];
}

// One request-scoped snapshot for the authorised entities, including both scenarios.
export async function forecastsFor(db, entityIds, { from, months = 12, stress: overrides = {}, positions } = {}) {
  if (!entityIds.length) return [];
  const settings = await latestSettings(db, from);
  const cfg = settings.cashflow || {};
  const entities = (await db.query('SELECT * FROM entities WHERE id = ANY($1)', [entityIds])).rows;
  const all = (await db.query("SELECT id, entity_id, name, purchase_price FROM properties WHERE entity_id = ANY($1) AND status <> 'sold'", [entityIds])).rows;
  const ids = all.map(p => p.id);
  const leases = ids.length ? (await db.query("SELECT * FROM tenancies WHERE property_id = ANY($1) AND status <> 'ended'", [ids])).rows : [];
  const debts = (await db.query('SELECT * FROM loans WHERE entity_id = ANY($1) AND (property_id IS NULL OR property_id=ANY($2))', [entityIds,ids])).rows;
  const policies = (await db.query('SELECT * FROM insurance_policies WHERE entity_id = ANY($1) AND (property_id IS NULL OR property_id=ANY($2))', [entityIds,ids])).rows;
  const items = ids.length ? (await db.query(`SELECT c.* FROM compliance_items c WHERE c.property_id = ANY($1) AND c.area_id IS NOT NULL AND ${certificateCounts('c')}`, [ids])).rows : [];
  const balances = positions ?? await cashPositions(db, entities);
  const values = await valuesOn(db, all, from > today() ? from : today());
  const byId = new Map(entities.map(e => [e.id,e]));
  const grouped = (rows,key) => {
    const groups = new Map();
    for(const row of rows) {
      if(!groups.has(row[key])) groups.set(row[key],[]);
      groups.get(row[key]).push(row);
    }
    return id => groups.get(id) || [];
  };
  const propertiesOf = grouped(all,'entity_id');
  const loansOf = grouped(debts,'entity_id');
  const insuranceOf = grouped(policies,'entity_id');
  const tenantsOf = grouped(leases,'property_id');
  const itemsOf = grouped(items,'property_id');
  return entityIds.filter(id => byId.has(id)).map(entityId => {
    const entity = byId.get(entityId);
    const properties = propertiesOf(entityId);
    const owned = new Set(properties.map(p=>p.id));
    const belongs = row => row.property_id == null || owned.has(row.property_id);
    const loans = loansOf(entityId).filter(belongs);
    const insurance = insuranceOf(entityId).filter(belongs);
    const tenancies = properties.flatMap(p=>tenantsOf(p.id));
    const licences = properties.flatMap(p=>itemsOf(p.id)).map(c=>licenceCost(c,settings.area_rules,from)).filter(Boolean);
    const funds = balances.get(entityId);
    const startCash = funds.cash ?? 0;
    const { reserve: reserveTarget, unknown } = ownerReserve(settings.reserves, properties.map((p) => ({ ...p, value: values.get(p.id).value })));
    const stress = { ...(cfg.stress || {}), ...overrides };
    const input = { from, months, startCash, reserveTarget, properties, tenancies, loans, insurance, licences, cfg, agentFeePercent: Number(settings.letting_agent_fee?.percentOfRent) || 0 };
    const missing = [...funds.cashMissing];
    for (const p of properties) if (!tenantsOf(p.id).length) missing.push(`${p.name}: no tenancy recorded, so no rent is counted`);
    for (const name of unknown) missing.push(`${name}: no value recorded, so no reserve is held back for it`);
    for (const l of loans) if (!l.balance || l.rate == null) missing.push(`${l.lender}: balance or rate missing`);
    return {
      entity_id: entityId, name: entity.name, kind: entity.kind,
      startCash, cashKnown: funds.cash != null, cashSource: funds.cashSource, cashOn: funds.cashOn,
      reserveTarget, stress,
      base: forecast(input),
      stressed: forecast({ ...input, stress }),
      missing,
    };
  });
}
