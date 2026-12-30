import { round2 } from '../../../src/lib/finance/payments.js';
// Lender pack (portfolio schedule, assets and liabilities) and capital allocation planner.
// Both build on netWorth(): value = latest valuation, else purchase price.
import { netWorth } from './networth.js';
import { latestSettings } from './settings.js';
import { ownerReserve } from '../../../src/lib/reserves.js';
import { liveOn, monthlyRent } from './tenancies.js';
import { headroom, projectFunding } from './capital.js';
import { loanPayment } from './cashflow.js';

const isCompany = (kind) => ['ltd_company', 'llp'].includes(kind);

async function loadDetail(db, nw, at) {
  const pids = nw.entities.flatMap((e) => e.properties.map((p) => p.property_id));
  const ids = nw.entities.map((e) => e.entity_id);
  const props = pids.length ? (await db.query('SELECT id, address, postcode, acquired_on, purchase_price, tenure FROM properties WHERE id = ANY($1)', [pids])).rows : [];
  const tenancies = pids.length ? (await db.query("SELECT * FROM tenancies WHERE property_id = ANY($1) AND status <> 'ended'", [pids])).rows : [];
  const loans = ids.length ? (await db.query('SELECT * FROM loans WHERE entity_id = ANY($1) ORDER BY lender', [ids])).rows : [];
  const rentOf = (pid) => round2(liveOn(tenancies.filter((t) => t.property_id === pid), at).reduce((s, t) => s + (monthlyRent(t) || 0), 0));
  return { props, loans, rentOf };
}

/** Everything a broker or lender asks for, per entity, on a date. */
export async function lenderPack(db, { at, entityIds = null }) {
  const nw = await netWorth(db, { at, entityIds });
  const { props, loans, rentOf } = await loadDetail(db, nw, at);
  const people = new Map((await db.query('SELECT id, name FROM people')).rows.map((p) => [p.id, p.name]));
  const entities = nw.entities.map((e) => {
    const schedule = e.properties.map((p) => {
      const d = props.find((x) => x.id === p.property_id) || {};
      const mine = loans.filter((l) => l.property_id === p.property_id);
      const rent = rentOf(p.property_id);
      const payment = round2(mine.reduce((s, l) => s + loanPayment(l, at), 0));
      const interest = round2(mine.reduce((s, l) => s + ((Number(l.balance) || 0) * (Number(l.rate) || 0)) / 1200, 0));
      return {
        ...p, address: d.address || null, postcode: d.postcode || null, acquired_on: d.acquired_on || null,
        purchase_price: d.purchase_price != null ? Number(d.purchase_price) : null, tenure: d.tenure || null,
        loans: mine.map((l) => ({ lender: l.lender, product: l.product, balance: Number(l.balance) || 0, rate: l.rate != null ? Number(l.rate) : null, rate_type: l.rate_type, fixed_until: l.fixed_until, term_end: l.term_end, repayment_type: l.repayment_type || 'interest_only', payment: loanPayment(l, at) })),
        rent, payment,
        icr: interest ? Math.round((rent / interest) * 100) : null,
        net: round2(rent - payment),
      };
    });
    const otherLoans = loans.filter((l) => l.entity_id === e.entity_id && !l.property_id)
      .map((l) => ({ lender: l.lender, product: l.product, balance: Number(l.balance) || 0, rate: l.rate != null ? Number(l.rate) : null, fixed_until: l.fixed_until }));
    const guarantees = loans.filter((l) => l.entity_id === e.entity_id && l.personal_guarantee_by?.length)
      .flatMap((l) => l.personal_guarantee_by.map((pid) => ({ person: people.get(pid) || pid || 'Unknown', lender: l.lender, balance: Number(l.balance) || 0 })));
    const rent = round2(schedule.reduce((s, p) => s + p.rent, 0));
    const payment = round2(schedule.reduce((s, p) => s + p.payment, 0));
    return {
      entity_id: e.entity_id, name: e.name, kind: e.kind,
      owners: e.owners.map((o) => ({ name: people.get(o.person_id) || 'Unknown', share: o.share })),
      schedule, otherLoans, guarantees,
      totals: { value: e.value, debt: e.debt, cash: e.cash, cashKnown: e.cashKnown, equity: e.equity, ltv: e.ltv, rentMonthly: rent, paymentMonthly: payment, netMonthly: round2(rent - payment), properties: schedule.length },
      unvalued: e.unvalued,
    };
  });
  return { at, entities, household: nw.household };
}

/**
 * How much could be put to work: cash above the reserve, plus equity each property could release
 * by refinancing to the target LTV, capped by the lender's rental cover test.
 */
export async function capitalPlan(db, { at, entityIds = null, overrides = {}, projects = null }) {
  const settings = await latestSettings(db, at);
  const cfg = { ...(settings.capital_planner || {}), ...overrides };
  const nw = await netWorth(db, { at, entityIds });
  const { loans, rentOf } = await loadDetail(db, nw, at);
  const funding = projects || await projectFunding(db, nw.entities.map(e => e.entity_id), at);
  const ltv = (Number(cfg.targetLtvPercent) || 0) / 100;
  const stress = (Number(cfg.stressRatePercent) || 0) / 100;
  const cost = Number(cfg.refinanceCostGbp) || 0;
  const minRelease = Number(cfg.minReleaseGbp) || 0;

  const entities = nw.entities.map((e) => {
    const icrPct = Number(isCompany(e.kind) ? cfg.icrCompanyPercent : cfg.icrPersonalPercent) || 0;
    const properties = e.properties.map((p) => {
      const rent = rentOf(p.property_id);
      const notes = [];
      if (p.value == null) return { property_id: p.property_id, name: p.name, value: null, debt: p.debt, rent, release: 0, worthIt: false, notes: ['No value: add a valuation'] };
      const byLtv = p.value * ltv;
      const byIcr = stress && icrPct ? (rent * 12) / (icrPct / 100) / stress : Infinity;
      if (!rent) notes.push('No rent recorded, so the rental cover test cannot be met');
      const maxLoan = Math.floor(Math.min(byLtv, byIcr));
      const release = Math.max(0, Math.floor(maxLoan - p.debt - cost));
      const limitedBy = byIcr < byLtv ? 'rent' : 'ltv';
      const fixed = loans.filter((l) => l.property_id === p.property_id && l.fixed_until && l.fixed_until > at);
      for (const l of fixed) notes.push(`${l.lender} fixed until ${l.fixed_until}${l.erc ? ` (early repayment charge: ${l.erc})` : ': check for an early repayment charge'}`);
      if (p.valueSource === 'purchase price') notes.push('Valued at purchase price; a new valuation may differ');
      return {
        property_id: p.property_id, name: p.name, value: p.value, debt: p.debt, rent,
        maxLoan: Number.isFinite(maxLoan) ? maxLoan : null, limitedBy, release,
        worthIt: release >= minRelease && release > 0, fixedUntil: fixed.map((l) => l.fixed_until).sort().at(-1) || null, notes,
      };
    });
    const cash = e.cashKnown ? e.cash : null;
    const { reserve } = ownerReserve(settings.reserves, e.properties);
    const cashAboveReserve = cash == null ? null : Math.max(0, round2(cash - reserve));
    const room = headroom({ cash }, reserve, funding.filter(p => p.entity_id === e.entity_id));
    const release = properties.filter((p) => p.worthIt).reduce((s, p) => s + p.release, 0);
    return {
      entity_id: e.entity_id, name: e.name, kind: e.kind, icrPercent: icrPct,
      cash, cashSource:e.cashSource, cashOn:e.cashOn, cashMissing:e.cashMissing, reserve, cashAboveReserve, ...room,
      release, available: room.availableToday == null ? null : round2(room.availableToday + release), properties,
    };
  });
  const total = key => entities.some(e => e[key] == null) ? null : round2(entities.reduce((s,e) => s+e[key],0));
  const available = total('available');
  const dealCash = Number(cfg.dealCashNeededGbp) || 0;
  return {
    at, cfg, entities,
    totals: {
      cashAboveReserve: total('cashAboveReserve'), committed: total('committed'), availableToday:total('availableToday'),
      release: entities.reduce((s, e) => s + e.release, 0),
      available,
      dealCashNeeded: dealCash,
      // A deal must fit one buyer. Do not pool spare cash across entities.
      deals: dealCash > 0 && available != null ? entities.reduce((n,e) => n + Math.max(0,Math.floor(e.available/dealCash)),0) : null,
    },
  };
}
