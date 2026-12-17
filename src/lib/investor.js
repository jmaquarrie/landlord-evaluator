import { holdYear } from './finance/deal.js';
import { analyseDeal } from './analyse.js';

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
export function scenario(deal, assumptions, buyBox, stress = {}, buyer) {
  deal = forBuyer(deal, buyer);
  const base = analyseDeal(deal, assumptions, buyBox);
  const result = analyseDeal(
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
    }).net / 12;
  return {
    ...result,
    vacant,
    id: deal.id,
    address: deal.address,
    stage: deal.stage,
    missing: ['purchasePrice', 'rent', 'arv'].filter((k) => !(result.inputs[k] > 0)),
  };
}

export function simulate(f, selected, stress = {}) {
  const sum = (fn) => selected.reduce((n, s) => n + fn(s), 0);
  const upfront = sum((s) => s.brr.cashIn);
  const monthly = sum((s) => s.monthly);
  const forecast = stress.portfolio ? f.stressed : f.base;
  const opening = f.available == null ? null : f.available - upfront;
  const months = forecast.rows.map((r, i) => {
    const returned = sum((s) => (i + 1 >= s.brr.months ? s.brr.released : 0));
    const income = sum((s) => {
      const elapsed = Math.max(0, i + 1 - s.brr.months);
      const empty = Math.min(elapsed, stress.void || 0);
      return (elapsed - empty) * s.monthly + empty * s.vacant;
    });
    return {
      month: r.month,
      returned,
      income,
      headroom: opening == null ? null : opening + r.cash - f.startCash + returned + income,
    };
  });
  const low = opening == null ? null : Math.min(opening, ...months.map((r) => r.headroom));
  return { upfront, monthly, opening, low, months };
}
