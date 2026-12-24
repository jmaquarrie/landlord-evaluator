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
          worksDelay: stress.delay || 0,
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
    missing: base.missing,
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

export const DEFAULT_GROWTH_PLAN = {
  horizonYears: 10,
  startingCash: 50000,
  annualContribution: 12000,
  reinvestCashflow: true,
  includeExisting: false,
  existingPropertyValue: 0,
  existingDebt: 0,
  existingAnnualNetRent: 0,
  propertyValue: 160000,
  cashPerDeal: 35000,
  ltvPercent: 75,
  mortgageRatePercent: 5.25,
  propertyGrowthPercent: 3.5,
  rentalYieldPercent: 7.5,
  operatingCostPercent: 25,
  rentGrowthPercent: 3.0,
  indexReturnPercent: 7.0,
  indexYieldPercent: 3.5,
  cashInterestPercent: 3.5,
};

/**
 * Multi-year scenario comparison: Adding properties (BRR/BTL) vs Holding cash vs Index fund.
 * Pure calculation for the Capital & growth planner.
 */
export function projectGrowthScenarios(input = {}) {
  const cfg = { ...DEFAULT_GROWTH_PLAN, ...input };
  const horizon = Math.max(1, Math.min(40, Math.round(Number(cfg.horizonYears) || 10)));
  const startingCash = Math.max(0, Number(cfg.startingCash) || 0);
  const annualContribution = Math.max(0, Number(cfg.annualContribution) || 0);
  const reinvest = Boolean(cfg.reinvestCashflow);
  const includeExisting = Boolean(cfg.includeExisting);
  const existingPropVal = includeExisting ? Math.max(0, Number(cfg.existingPropertyValue) || 0) : 0;
  const existingDebt = includeExisting ? Math.max(0, Number(cfg.existingDebt) || 0) : 0;
  const existingAnnualRent = includeExisting ? Number(cfg.existingAnnualNetRent) || 0 : 0;

  const basePropVal = Math.max(0, Number(cfg.propertyValue) || 0);
  const baseCashPerDeal = Math.max(0, Number(cfg.cashPerDeal) || 0);
  const ltv = Math.max(0, Math.min(100, Number(cfg.ltvPercent) || 0)) / 100;
  const mortRate = Math.max(0, Number(cfg.mortgageRatePercent) || 0) / 100;
  const propGrowth = (Number(cfg.propertyGrowthPercent) || 0) / 100;
  const rentYield = Math.max(0, Number(cfg.rentalYieldPercent) || 0) / 100;
  const opCost = Math.max(0, Math.min(100, Number(cfg.operatingCostPercent) || 0)) / 100;
  const rentGrowth = (Number(cfg.rentGrowthPercent) || 0) / 100;
  const indexReturn = (Number(cfg.indexReturnPercent) || 0) / 100;
  const indexYield = Math.max(0, Number(cfg.indexYieldPercent) || 0) / 100;
  const cashRate = Math.max(0, Number(cfg.cashInterestPercent) || 0) / 100;

  const startYear = new Date().getUTCFullYear();
  let propCashPot = startingCash;
  let newPropVal = 0;
  let newDebt = 0;
  let propertiesAdded = 0;
  let annualGrossRent = 0;
  let indexBalance = startingCash;
  let cashBalance = startingCash;

  const baseExistingEquity = existingPropVal - existingDebt;
  const rows = [
    {
      year: 0,
      calendarYear: startYear,
      label: 'Now',
      contributed: Math.round(startingCash),
      propertiesAdded: 0,
      boughtThisYear: 0,
      propertyAssetValue: Math.round(existingPropVal),
      propertyDebt: Math.round(existingDebt),
      propertyCashPot: Math.round(propCashPot),
      propertyNetWorth: Math.round(startingCash + baseExistingEquity),
      propertyIncome: Math.round(existingAnnualRent),
      indexNetWorth: Math.round(startingCash + baseExistingEquity),
      indexIncome: Math.round(startingCash * indexYield + existingAnnualRent),
      cashNetWorth: Math.round(startingCash + baseExistingEquity),
      cashIncome: Math.round(startingCash * cashRate + existingAnnualRent),
    },
  ];

  for (let y = 1; y <= horizon; y++) {
    const dealScale = (1 + Math.max(0, propGrowth)) ** (y - 1);
    const dealValue = basePropVal * dealScale;
    const dealCashRequired = baseCashPerDeal * dealScale;

    propCashPot += annualContribution;
    let boughtThisYear = 0;
    while (dealCashRequired > 0 && propCashPot >= dealCashRequired && boughtThisYear < 10) {
      propCashPot -= dealCashRequired;
      newPropVal += dealValue;
      newDebt += dealValue * ltv;
      annualGrossRent += dealValue * rentYield;
      propertiesAdded += 1;
      boughtThisYear += 1;
    }

    const operatingCosts = annualGrossRent * opCost;
    const mortgageInterest = newDebt * mortRate;
    const netPropRent = annualGrossRent - operatingCosts - mortgageInterest;
    const potInterest = Math.max(0, propCashPot) * cashRate;
    const propPassiveIncome = netPropRent + potInterest;

    newPropVal *= 1 + propGrowth;
    annualGrossRent *= 1 + rentGrowth;
    propCashPot += potInterest;
    if (reinvest) propCashPot += netPropRent;

    // Index fund
    indexBalance += annualContribution;
    const indexTotalRet = indexBalance * indexReturn;
    const indexPassive = indexBalance * indexYield;
    indexBalance += reinvest ? indexTotalRet : indexTotalRet - indexPassive;

    // Holding cash
    cashBalance += annualContribution;
    const cashPassive = cashBalance * cashRate;
    if (reinvest) cashBalance += cashPassive;

    const existingValY = existingPropVal * (1 + propGrowth) ** y;
    const existingEqY = existingValY - existingDebt;
    const existingRentY = existingAnnualRent * (1 + rentGrowth) ** (y - 1);

    rows.push({
      year: y,
      calendarYear: startYear + y,
      label: `Yr ${y}`,
      contributed: Math.round(startingCash + annualContribution * y),
      propertiesAdded,
      boughtThisYear,
      propertyAssetValue: Math.round(newPropVal + existingValY),
      propertyDebt: Math.round(newDebt + existingDebt),
      propertyCashPot: Math.round(propCashPot),
      propertyNetWorth: Math.round(newPropVal - newDebt + propCashPot + existingEqY),
      propertyIncome: Math.round(propPassiveIncome + existingRentY),
      indexNetWorth: Math.round(indexBalance + existingEqY),
      indexIncome: Math.round(indexPassive + existingRentY),
      cashNetWorth: Math.round(cashBalance + existingEqY),
      cashIncome: Math.round(cashPassive + existingRentY),
    });
  }

  const final = rows[rows.length - 1];
  const rankings = [
    { id: 'property', label: 'Adding properties (BRR/BTL)', netWorth: final.propertyNetWorth, income: final.propertyIncome },
    { id: 'index', label: 'Index fund', netWorth: final.indexNetWorth, income: final.indexIncome },
    { id: 'cash', label: 'Holding cash', netWorth: final.cashNetWorth, income: final.cashIncome },
  ].sort((a, b) => b.netWorth - a.netWorth);

  return {
    cfg,
    horizon,
    rows,
    final,
    bestByNetWorth: rankings[0],
    rankings,
  };
}

