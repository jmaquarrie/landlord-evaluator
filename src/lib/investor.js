import { holdYear } from './finance/deal.js';
import { analyseDeal } from './analyse.js';
import { isInactiveDeal, milestoneStage } from './defaults.js';

// Run each proposal through the same engine as its deal screen.
export function forBuyer(deal, buyer) {
  if (!buyer) return deal;
  return {
    ...deal,
    overrides: {
      ...deal.overrides,
      buyer: {
        ...deal.overrides?.buyer,
        type: buyer.type,
        ...(buyer.owners?.length ? { owners: buyer.owners.map((o) => ({ ...o, income: o.income ?? 0 })) } : {}),
      },
    },
  };
}
export function canModel(deal, settings, entityId) {
  return (
    !deal.sample &&
    !deal.projectId &&
    !deal.propertyId &&
    (!deal.buyerId || deal.buyerId === entityId) &&
    deal.stage !== 'Dropped' &&
    (!isInactiveDeal(deal, settings) || deal.stage === milestoneStage(settings, 'accepted'))
  );
}

export function scenario(deal, assumptions, buyBox, stress = {}, buyer) {
  deal = forBuyer(deal, buyer);
  const base = analyseDeal(deal, assumptions, buyBox);
  const result = !(stress.delay || stress.value || stress.rate || stress.works)
    ? base
    : analyseDeal(
        {
          ...deal,
          monthsToRefi: base.inputs.monthsToRefi + (stress.delay || 0),
          refurbCost: (Number(deal.refurbCost) || 0) + (base.inputs.refurbCost * (stress.works || 0)) / 100,
          arv: base.inputs.arv * (1 - (stress.value || 0) / 100),
          overrides: {
            ...deal.overrides,
            refi: { ...deal.overrides?.refi, rate: base.A.refi.rate + (stress.rate || 0) / 100 },
          },
        },
        assumptions,
        buyBox,
      );
  const vacant =
    holdYear({
      monthlyRent: 0,
      loan: result.brr.refiLoan,
      balance: result.brr.refiLoan,
      rate: result.A.refi.rate,
      A: result.A,
      serviceCharge: result.inputs.serviceCharge,
    }).preTax / 12;
  return {
    ...result,
    vacant,
    beforeTax: result.y1.preTax / 12,
    id: deal.id,
    address: deal.address,
    stage: deal.stage,
    // A stress test can reduce the valuation to zero. Keep the purchase
    // and show the bridge repayment shortfall instead of dropping the deal.
    missing: ['purchasePrice', 'rent', 'arv'].filter((k) => !(base.inputs[k] > 0)),
  };
}

const round = (n) => Math.round(n * 100) / 100;

// Month zero is now. At each month end, operating cash and any refinancing
// arrive before the next purchase. Reserve the full deal cost when it starts.
// Keep monthly after-tax deal estimates separate from pre-tax bank forecasts.
export function simulate(f, selected, stress = {}, { starts = {}, releases = [] } = {}) {
  const sum = (fn) => selected.reduce((n, s) => n + fn(s), 0);
  const start = (s) => (Object.hasOwn(starts, s.id) ? starts[s.id] : 0);
  const upfront = round(sum((s) => s.brr.cashIn));
  const monthly = round(sum((s) => s.monthly));
  const monthlyPreTax = round(sum((s) => s.beforeTax));
  const forecast = stress.portfolio ? f.stressed : f.base;
  const now = round(sum((s) => (start(s) === 0 ? s.brr.cashIn : 0)));
  const opening = f.available == null ? null : round(f.available - now);
  const months = forecast.rows.map((r, i) => {
    const t = i + 1;
    const cost = round(sum((s) => (start(s) === t ? s.brr.cashIn : 0)));
    const reserved = round(sum((s) => (start(s) <= t ? s.brr.cashIn : 0)));
    const returned = round(sum((s) => (t >= start(s) + s.brr.months ? s.brr.released : 0)));
    const planned = round(releases.reduce((n, p) => n + (p.month <= t ? p.amount : 0), 0));
    const income = round(
      sum((s) => {
        const elapsed = Math.max(0, t - start(s) - s.brr.months);
        const empty = Math.min(elapsed, stress.void || 0);
        return (elapsed - empty) * s.beforeTax + empty * s.vacant;
      }),
    );
    const existing = round(r.cash - f.startCash);
    return {
      month: r.month,
      cost,
      reserved,
      returned,
      planned,
      existing,
      income,
      headroom: f.available == null ? null : round(f.available - reserved + existing + returned + planned + income),
    };
  });
  const low = opening == null ? null : Math.min(opening, ...months.map((r) => r.headroom));
  const lowAt = low == null ? null : low === opening ? 'now' : months.find((r) => r.headroom === low)?.month;
  const firstShort = opening == null ? null : opening < 0 ? 'now' : months.find((r) => r.headroom < 0)?.month || null;
  return { upfront, now, monthly, monthlyPreTax, opening, low, lowAt, firstShort, months };
}

// Find a window for this deal with all other selected purchases held fixed.
// Require its refinance to fit inside the forecast before calling it funded.
export function earliestStart(f, selected, deal, stress = {}, options = {}) {
  if (f.available == null) return { reason: 'unknown' };
  const last = f.base.rows.length - Math.ceil(deal.brr.months);
  if (last < 0) return { reason: 'outside' };
  const group = [...selected.filter((s) => s.id !== deal.id), deal];
  for (let i = 0; i <= last; i++) {
    const run = simulate(f, group, stress, { ...options, starts: { ...options.starts, [deal.id]: i } });
    if (run.low >= 0) return { offset: i, month: i === 0 ? 'now' : run.months[i - 1].month, low: run.low };
  }
  return { reason: 'short' };
}

export function projectReleases(projects, forecast) {
  return projects
    .filter((p) => p.active && !p.refinanced && p.plan?.released && p.refi_due && p.entity_id === forecast.entity_id)
    .map((p) => ({
      id: p.id,
      name: p.name,
      amount: round(p.plan.released),
      due: p.refi_due,
      month: forecast.base.rows.findIndex((r) => r.month.slice(0, 7) === p.refi_due.slice(0, 7)) + 1,
    }))
    .filter((p) => p.month > 0);
}
