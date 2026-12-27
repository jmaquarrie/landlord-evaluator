import { cashOnCash, netYield, npv } from './returns.js';
import { corporationTax, gainsTax, marginalRate, personalPropertyTax, purchaseTax } from './tax.js';
import { remortgageMonths } from '../defaults.js';

// ---------------------------------------------------------------- helpers

export function monthlyPayment(principal, annualRate, years) {
  if (!(principal > 0)) return 0;
  const r = annualRate / 12;
  const n = years * 12;
  if (r === 0) return principal / n;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
}

export function balanceAfter(principal, annualRate, years, monthsPaid) {
  if (!(principal > 0)) return 0;
  const r = annualRate / 12;
  const n = years * 12;
  const k = Math.min(monthsPaid, n);
  if (r === 0) return principal * (1 - k / n);
  const pmt = monthlyPayment(principal, annualRate, years);
  return Math.max(0, principal * Math.pow(1 + r, k) - pmt * ((Math.pow(1 + r, k) - 1) / r));
}

/** IRR for cash flows at fractional year times: [{ t, amount }]. Returns null when undefined. */
export function xirr(flows) {
  const npv = (rate) => flows.reduce((s, f) => s + f.amount / Math.pow(1 + rate, f.t), 0);
  let lo = -0.99;
  let hi = 10;
  const fLo = npv(lo);
  const fHi = npv(hi);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (npv(mid) * fLo > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Internal Rate of Return for regular annual cashflows [cf0, cf1, ..., cfN].
 * Uses Newton-Raphson from multiple starting guesses with a bracketed bisection fallback.
 * Returns null if there is no sign change or no valid root exists (> -1).
 */
export function computeIrr(cashflows) {
  if (!Array.isArray(cashflows) || cashflows.length < 2) return null;
  const cfs = cashflows.map(Number);
  if (cfs.some((c) => !Number.isFinite(c))) return null;
  const hasPos = cfs.some((c) => c > 0);
  const hasNeg = cfs.some((c) => c < 0);
  if (!hasPos || !hasNeg) return null;

  const npv = (r) => {
    let sum = 0;
    for (let t = 0; t < cfs.length; t += 1) {
      sum += cfs[t] / Math.pow(1 + r, t);
    }
    return sum;
  };
  const dNpv = (r) => {
    let sum = 0;
    for (let t = 1; t < cfs.length; t += 1) {
      sum += (-t * cfs[t]) / Math.pow(1 + r, t + 1);
    }
    return sum;
  };

  for (const guess of [0.15, 0.05, 0.3, -0.05]) {
    let r = guess;
    for (let i = 0; i < 60; i += 1) {
      const f = npv(r);
      if (!Number.isFinite(f)) break;
      if (Math.abs(f) < 1e-7 && r > -1) return r;
      const df = dNpv(r);
      if (!Number.isFinite(df) || Math.abs(df) < 1e-12) break;
      const next = r - f / df;
      if (!Number.isFinite(next) || next <= -0.9999 || next > 100) break;
      if (Math.abs(next - r) < 1e-9 && Math.abs(npv(next)) < 1e-6) return next;
      r = next;
    }
  }

  // Bisection fallback over ordered grid points (checking positive rates first).
  const grid = [-0.99, -0.9, -0.75, -0.5, -0.25, -0.1, -0.01, 0, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10];
  const pairs = [];
  for (let i = 0; i < grid.length - 1; i += 1) {
    pairs.push([grid[i], grid[i + 1]]);
  }
  pairs.sort((a, b) => Math.abs((a[0] + a[1]) / 2 - 0.15) - Math.abs((b[0] + b[1]) / 2 - 0.15));

  for (const [a, b] of pairs) {
    let lo = a;
    let hi = b;
    let fLo = npv(lo);
    const fHi = npv(hi);
    if (!Number.isFinite(fLo) || !Number.isFinite(fHi)) continue;
    if (Math.abs(fLo) < 1e-9) return lo;
    if (Math.abs(fHi) < 1e-9) return hi;
    if (fLo * fHi > 0) continue;
    for (let i = 0; i < 100; i += 1) {
      const mid = (lo + hi) / 2;
      const fMid = npv(mid);
      if (!Number.isFinite(fMid)) break;
      if (Math.abs(fMid) < 1e-9 || hi - lo < 1e-9) return mid;
      if (fLo * fMid <= 0) {
        hi = mid;
      } else {
        lo = mid;
        fLo = fMid;
      }
    }
    return (lo + hi) / 2;
  }

  return null;
}

function isAdditional(A) {
  return A.buyer.type === 'company' || A.buyer.ownsOtherHome;
}

function ownersOf(A) {
  const owners = A.buyer.owners?.length ? A.buyer.owners : [{ income: 0, share: 1 }];
  const total = owners.reduce((s, o) => s + (Number(o.share) || 0), 0) || owners.length;
  return owners.map((o) => ({ ...o, share: (Number(o.share) || 0) / total || 1 / owners.length }));
}

/** Rental cover lenders want: 125% for companies and basic-rate taxpayers, 145% for higher-rate. */
export function requiredIcr(A) {
  if (A.buyer.type === 'company') return 1.25;
  const top = Math.max(...ownersOf(A).map((o) => marginalRate(Number(o.income) || 0)));
  return top >= 0.4 ? 1.45 : 1.25;
}

// ---------------------------------------------------------------- BRR

/** How a purchase is paid for. 'mortgage' keeps the first mortgage: nothing is ever borrowed against the value after works. */
export const PURCHASE_MODES = ['mortgage', 'remortgage', 'refinance'];

/**
 * Buy, refurbish, refinance. `deal` needs purchasePrice, refurbCost, arv, rent
 * (monthly), monthsToRefi, and optional purchaseMode:
 *   'mortgage'    buy with a mortgage and keep it
 *   'remortgage'  buy with a mortgage, then replace it with one on the value after works
 *   'refinance'   buy with a bridge or cash, then a mortgage on the value after works
 * Returns every line of the cash waterfall. `bridge` is whichever first loan the refinance pays off.
 */
export function calcBrr(deal, A) {
  const price = Math.max(0, Number(deal.purchasePrice) || 0);
  const explicitMode = PURCHASE_MODES.includes(deal.purchaseMode) ? deal.purchaseMode : null;
  const remortgage = explicitMode === 'remortgage';
  const rawMonths = deal.monthsToRefi;
  const hasMonths = rawMonths !== undefined && rawMonths !== null && rawMonths !== '' && Number.isFinite(Number(rawMonths));
  const givenMonths = hasMonths ? Math.max(0, Number(rawMonths)) : 6;
  // Buying with a mortgage and replacing it the same day isn't a plan, so no months means the usual wait.
  const months = explicitMode === 'mortgage' ? 0 : remortgage ? givenMonths || remortgageMonths(A) : givenMonths;
  const directMortgage = explicitMode === 'mortgage' || (explicitMode === null && months === 0);
  const arv = Math.max(0, Number(deal.arv) || 0);
  const rent = Math.max(0, Number(deal.rent) || 0);
  // Rent the lender counts for the refinance: normally the rent, but an SA lender may count a
  // different figure (holiday-let or long-let rent). Set by applyStrategy in strategy.js.
  const refiRent = Number(deal.refiRent) > 0 ? Number(deal.refiRent) : rent;
  const nation = deal.nation || A.buyer.nation;

  const stampDuty = purchaseTax(price, { nation, additional: isAdditional(A) });
  const purchaseFees = A.purchase.legals + A.purchase.survey + (A.purchase.otherFees || 0);
  const works = (Number(deal.refurbCost) || 0) * (1 + A.refurb.contingencyPct);
  const icr = requiredIcr(A);
  const icrLoan = refiRent > 0 ? (refiRent * 12) / (icr * A.refi.icrStressRate) : 0;

  // A mortgage at purchase lends on the price. Model an explicit deposit as entered; lender limits are shown separately.
  const firstMortgage = () => {
    const specified = deal.mortgageDeposit != null && deal.mortgageDeposit !== '' && Number.isFinite(Number(deal.mortgageDeposit));
    const depositRate = specified ? Math.min(1, Math.max(0, Number(deal.mortgageDeposit))) : 1 - A.refi.ltv;
    const ltvLoan = price * (1 - depositRate);
    return { depositRate, ltvLoan, loan: specified ? ltvLoan : Math.min(ltvLoan, icrLoan) };
  };

  if (directMortgage) {
    const { depositRate, ltvLoan, loan: refiLoan } = firstMortgage();
    const limitedBy = icrLoan < ltvLoan ? 'rent' : 'ltv';
    const deposit = price - refiLoan;
    const mortgageFee = explicitMode === 'mortgage' ? refiLoan * (A.refi.productFeePct || 0) : 0;
    const cashIn = deposit + stampDuty + purchaseFees + works + mortgageFee;
    const endValue = arv || price;
    return {
      price,
      months: 0,
      purchaseMode: 'mortgage',
      directMortgage: true,
      depositRate,
      arv,
      rent,
      bridge: 0,
      deposit,
      stampDuty,
      purchaseFees,
      bridgeFees: 0,
      bridgeInterest: 0,
      works,
      holding: 0,
      mortgageFee,
      cashIn,
      refiLoan,
      ltvLoan,
      icrLoan,
      limitedBy,
      requiredIcr: icr,
      icrCover: refiLoan > 0 ? (refiRent * 12) / (refiLoan * A.refi.icrStressRate) : 0,
      refiRent,
      refiFees: 0,
      released: 0,
      moneyLeftIn: cashIn,
      recycledPct: 0,
      equityAfterRefi: endValue - refiLoan,
      costBase: price + stampDuty + purchaseFees + works,
    };
  }

  const first = remortgage ? firstMortgage() : null;
  const bridge = first ? first.loan : A.bridging.use ? price * A.bridging.ltv : 0;
  const deposit = price - bridge;
  const bridgeFees = first ? 0 : bridge * (A.bridging.arrangementPct + A.bridging.exitPct);
  // While it is empty you pay the first loan's interest and the holding costs. A first mortgage can be kept for
  // years, so after that it is let: a shortfall is added to your cash in, and a surplus is not counted.
  const emptyMonths = first ? Math.min(months, (Number(A.refurb.lettingMonths) || 0) + (Number(deal.worksDelay) || 0)) : months;
  const letMonths = months - emptyMonths;
  const bridgeInterest = bridge * (first ? A.refi.rate / 12 : A.bridging.monthlyRate) * emptyMonths;
  const letShortfall = letMonths > 0
    ? Math.max(0, -holdYear({ monthlyRent: rent, loan: bridge, balance: bridge, rate: A.refi.rate, A, serviceCharge: Number(deal.serviceCharge) || 0 }).net / 12) * letMonths
    : 0;
  const mortgageFee = first ? bridge * (A.refi.productFeePct || 0) : 0;
  const exitCharge = first ? bridge * Math.min(1, Math.max(0, Number(deal.earlyRepaymentPct) || 0)) : 0;
  const holding = A.refurb.holdingPerMonth * emptyMonths;
  const cashIn = deposit + stampDuty + purchaseFees + mortgageFee + bridgeFees + bridgeInterest + works + holding + letShortfall;

  const ltvLoan = arv * A.refi.ltv;
  const refiLoan = Math.min(ltvLoan, icrLoan);
  const limitedBy = icrLoan < ltvLoan ? 'rent' : 'ltv';
  const refiFees = refiLoan * A.refi.productFeePct + A.refi.brokerFee + A.refi.valuationFee + A.refi.legals;
  const released = refiLoan - bridge - exitCharge - refiFees;
  const moneyLeftIn = cashIn - released;

  return {
    price,
    months,
    purchaseMode: remortgage ? 'remortgage' : 'refinance',
    directMortgage: false,
    ...(first ? { depositRate: first.depositRate } : {}),
    arv,
    rent,
    bridge,
    deposit,
    stampDuty,
    purchaseFees,
    bridgeFees,
    bridgeInterest,
    works,
    holding,
    emptyMonths,
    letMonths,
    letShortfall,
    mortgageFee,
    exitCharge,
    cashIn,
    refiLoan,
    ltvLoan,
    icrLoan,
    limitedBy,
    requiredIcr: icr,
    icrCover: refiLoan > 0 ? (refiRent * 12) / (refiLoan * A.refi.icrStressRate) : 0,
    refiRent,
    refiFees,
    released,
    moneyLeftIn,
    recycledPct: cashIn > 0 ? Math.max(0, Math.min(1, released / cashIn)) : 0,
    equityAfterRefi: arv - refiLoan,
    // Cost base for tax on sale: purchase, purchase costs and works.
    costBase: price + stampDuty + purchaseFees + works,
  };
}

// ---------------------------------------------------------------- hold

/** One year of letting, given the rent that year and the loan. */
export function holdYear({ monthlyRent, loan, balance, rate, A, serviceCharge = 0 }) {
  const gross = monthlyRent * 12;
  const voids = gross * A.operating.voidPct;
  const collected = gross - voids;
  const management = collected * A.operating.managementPct;
  const maintenance = gross * A.operating.maintenancePct;
  const fixed = A.operating.insurance + A.operating.compliance + (A.operating.other || 0) + serviceCharge * 12;
  const opex = management + maintenance + fixed;

  const interest = balance * rate;
  const debtService =
    A.refi.repayment === 'repayment' ? Math.min(monthlyPayment(loan, rate, A.refi.termYears) * 12, balance + interest) : interest;
  const principal = Math.max(0, debtService - interest);

  const profitBeforeFinance = collected - opex;
  let tax;
  if (A.buyer.type === 'company') {
    tax = corporationTax(profitBeforeFinance - interest);
  } else {
    tax = ownersOf(A).reduce(
      (s, o) =>
        s +
        personalPropertyTax({
          otherIncome: Number(o.income) || 0,
          profitBeforeFinance: profitBeforeFinance * o.share,
          financeCosts: interest * o.share,
          propertyRates2027: A.buyer.propertyRates2027,
        }),
      0,
    );
  }
  const preTax = collected - opex - debtService;
  return {
    gross,
    voids,
    collected,
    management,
    maintenance,
    insurance: A.operating.insurance,
    compliance: A.operating.compliance + (A.operating.other || 0),
    serviceCharge: serviceCharge * 12,
    opex,
    interest,
    debtService,
    principal,
    tax,
    preTax,
    net: preTax - tax,
  };
}

/** Rent at which after-tax cashflow is zero. */
export function breakEvenRent(deal, A) {
  const brr = calcBrr(deal, A);
  let lo = 0;
  let hi = 20000;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    const y = holdYear({ monthlyRent: mid, loan: brr.refiLoan, balance: brr.refiLoan, rate: A.refi.rate, A, serviceCharge: deal.serviceCharge });
    if (y.net > 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

// ---------------------------------------------------------------- long term

/**
 * Year-by-year projection after refinance, and the index-fund alternative.
 * mode 'tied': the fund gets the money you actually leave in the deal.
 * mode 'full': the fund gets all your cash; the property side keeps returned capital as cash.
 */
export function project(deal, A, { years = 25, mode = 'tied', reinvest = false } = {}) {
  const brr = calcBrr(deal, A);
  const g = A.growth;
  const owners = ownersOf(A);
  const loan = brr.refiLoan;
  let balance = loan;
  let value = brr.arv || brr.price;
  let rent = brr.rent;
  let cumCash = 0;
  let reinvestFund = 0;
  const leftIn = Math.max(0, brr.moneyLeftIn);
  let fund = mode === 'full' ? brr.cashIn : leftIn;
  const returnedCash = mode === 'full' ? Math.max(0, brr.released) : 0;

  const exitPosition = (v, bal) => {
    const netSale = v * (1 - A.exit.sellingPct);
    const gain = netSale - brr.costBase;
    const tax =
      A.buyer.type === 'company'
        ? corporationTax(gain)
        : gainsTax(gain, {
            buyerType: 'individual',
            otherIncome: Math.max(...owners.map((o) => Number(o.income) || 0)),
            owners: owners.length,
          });
    return { netSale, tax, equity: netSale - bal - tax };
  };

  const rows = [];
  const start = exitPosition(value, balance);
  rows.push({
    year: 0,
    value,
    balance,
    equity: value - balance,
    cashflow: 0,
    cumCash: 0,
    propertyWealth: mode === 'full' ? brr.cashIn : leftIn,
    exitEquity: start.equity,
    indexFund: fund,
  });

  for (let year = 1; year <= years; year += 1) {
    const rate = year <= g.fixYears ? A.refi.rate : g.rateAfterFix;
    const y = holdYear({ monthlyRent: rent, loan, balance, rate, A, serviceCharge: deal.serviceCharge });
    balance = Math.max(0, balance - y.principal);
    value *= 1 + g.housePrice;
    cumCash += y.net;
    if (reinvest) reinvestFund = reinvestFund * (1 + g.indexFund) + Math.max(0, y.net);
    fund *= 1 + g.indexFund;
    const exit = exitPosition(value, balance);
    const cashSide = reinvest ? reinvestFund + Math.min(0, cumCash) : cumCash;
    rows.push({
      year,
      rate,
      rent,
      value,
      balance,
      equity: value - balance,
      cashflow: y.net,
      cumCash,
      exitEquity: exit.equity,
      saleTax: exit.tax,
      propertyWealth: exit.equity + cashSide + returnedCash,
      indexFund: fund,
    });
    rent *= 1 + g.rent;
  }
  return { brr, rows };
}

/** Your cash over a deal, dated in years: all of it in, what the refinance returns, each year's cash, then the sale. */
export function dealFlows({ brr, rows }, exitYear = 10) {
  const refiT = brr.months / 12;
  const flows = [
    { t: 0, amount: -brr.cashIn },
    { t: refiT, amount: brr.released },
  ];
  for (let y = 1; y <= exitYear; y += 1) flows.push({ t: refiT + y, amount: rows[y].cashflow });
  flows.push({ t: refiT + exitYear, amount: rows[exitYear].exitEquity });
  return flows;
}

/**
 * The measures a deal is judged by, meaning what they mean everywhere else (returns.js). Cash is after tax, as on the
 * deal's other pages, and the yield is on everything it costs you. `need` is the yearly return for the NPV.
 */
export function dealReturns(deal, A, { years = 10, need = A.growth.indexFund } = {}) {
  const { brr, rows } = project(deal, A, { years });
  const y = holdYear({ monthlyRent: brr.rent, loan: brr.refiLoan, balance: brr.refiLoan, rate: A.refi.rate, A, serviceCharge: deal.serviceCharge });
  const flows = dealFlows({ brr, rows }, years);
  return {
    years, need, cost: brr.costBase, leftIn: brr.moneyLeftIn, yearly: y.net,
    netYield: netYield({ rent: y.collected, costs: y.opex, value: brr.costBase }),
    cashOnCash: cashOnCash({ cash: y.net, cashIn: brr.moneyLeftIn }), allCashOut: brr.moneyLeftIn <= 0,
    irr: xirr(flows), npv: npv(flows, need),
  };
}

/**
 * What a deal said the property would do once refinanced, in the measures an owned property is judged by
 * (server/src/domain/performance.js): before tax, with the yield on its value.
 */
export function dealForecast(deal, A) {
  const brr = calcBrr(deal, A);
  const y = holdYear({ monthlyRent: brr.rent, loan: brr.refiLoan, balance: brr.refiLoan, rate: A.refi.rate, A, serviceCharge: deal.serviceCharge });
  return {
    monthRent: brr.rent, cost: brr.costBase, value: deal.arv, cashIn: brr.moneyLeftIn, cash: y.preTax,
    netYield: netYield({ rent: y.collected, costs: y.opex, value: deal.arv }), cashOnCash: cashOnCash({ cash: y.preTax, cashIn: brr.moneyLeftIn }),
  };
}

/** Annualised return on the cash you put in, selling at `exitYear`. The only IRR a deal has. */
export const dealIrr = (deal, A, exitYear = 10) => xirr(dealFlows(project(deal, A, { years: exitYear }), exitYear));

/**
 * The IRR of a deal at one offer price: `dealIrr`, with what it was worked out from. It counts the
 * months when all your cash is in, so it matches the long-term page. `irrInfinite` is only for a deal that
 * gives all your cash back so soon that a yearly rate means nothing.
 */
export function brrOfferIrr(deal, A, { holdYears = 10 } = {}) {
  const years = Math.max(1, Math.round(Number(holdYears) || 10));
  const { brr, rows } = project(deal, A, { years });
  const cashflows = dealFlows({ brr, rows }, years);
  const irr = xirr(cashflows);
  return { irr, irrInfinite: irr === null && brr.moneyLeftIn <= 0, cashflows, brr, rows };
}

/**
 * Model a list of offer price points `{ key, label, offerPrice, isCustom? }` for BRR Price Offer Modelling.
 * Compares each offer's IRR against `targetIrr` (default 0.20 = 20%).
 */
export function modelOfferPoints(deal, A, points, { holdYears = 10, targetIrr = 0.20 } = {}) {
  const target = Number.isFinite(Number(targetIrr)) ? Number(targetIrr) : 0.20;
  return points.map((pt) => {
    const simInputs = { ...deal, purchasePrice: pt.offerPrice };
    const { irr, irrInfinite, brr, rows } = brrOfferIrr(simInputs, A, { holdYears });
    const netYearly = rows[1]?.cashflow ?? 0;
    const monthly = netYearly / 12;
    const roi = brr.moneyLeftIn > 0 ? (netYearly / brr.moneyLeftIn) * 100 : null;
    const grossYield = pt.offerPrice > 0 ? (simInputs.rent * 12) / pt.offerPrice : 0;
    const irrPct = irr != null ? Math.round(irr * 1000) / 10 : null;
    const meetsTargetIrr = irrInfinite || (irr != null && irr >= target);
    return {
      ...pt,
      stampDuty: brr.stampDuty,
      moneyLeftIn: Math.round(brr.moneyLeftIn),
      monthly: Math.round(monthly),
      roiPct: roi != null ? Math.round(roi * 10) / 10 : null,
      irr,
      irrPct,
      irrInfinite,
      meetsTargetIrr,
      netYearly,
      grossYield,
    };
  });
}

// ---------------------------------------------------------------- search tools

/** Highest purchase price that keeps money left in at or under `target`. */
export function maxOffer(deal, A, target) {
  const left = (p) => calcBrr({ ...deal, purchasePrice: p }, A).moneyLeftIn;
  if (left(1000) > target) return 0;
  let lo = 1000;
  let hi = Math.max(1000000, (Number(deal.arv) || Number(deal.purchasePrice) || 0) * 2);
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (left(mid) <= target) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo / 500) * 500;
}

export function stressTests(deal, A, target) {
  const isDirect =
    deal.purchaseMode === 'mortgage' ||
    (!PURCHASE_MODES.includes(deal.purchaseMode) &&
      deal.monthsToRefi !== undefined &&
      deal.monthsToRefi !== null &&
      deal.monthsToRefi !== '' &&
      Number(deal.monthsToRefi) === 0);
  const hasExplicitMonths =
    deal.monthsToRefi !== undefined &&
    deal.monthsToRefi !== null &&
    deal.monthsToRefi !== '' &&
    Number.isFinite(Number(deal.monthsToRefi));
  const baseMonths = isDirect ? 0 : hasExplicitMonths ? Math.max(0, Number(deal.monthsToRefi)) : 6;
  const scenarios = [
    { id: 'base', label: 'Base case', deal, A },
    { id: 'arv', label: 'ARV down-valued 10%', deal: { ...deal, arv: deal.arv * 0.9 }, A },
    { id: 'refurb', label: 'Refurb overrun 20%', deal: { ...deal, refurbCost: deal.refurbCost * 1.2 }, A },
    ...(!isDirect ? [{ id: 'time', label: 'Works take 3 months longer', deal: { ...deal, monthsToRefi: baseMonths + 3, worksDelay: 3 }, A }] : []),
    { id: 'rate', label: 'Mortgage rate 2% higher', deal, A: { ...A, refi: { ...A.refi, rate: A.refi.rate + 0.02, icrStressRate: A.refi.icrStressRate + 0.02 } } },
    { id: 'rent', label: 'Rent 10% lower', deal: { ...deal, rent: deal.rent * 0.9, ...(deal.refiRent ? { refiRent: deal.refiRent * 0.9 } : {}) }, A },
    { id: 'combo', label: 'ARV −10% and refurb +20%', deal: { ...deal, arv: deal.arv * 0.9, refurbCost: deal.refurbCost * 1.2 }, A },
  ];
  return scenarios.map((s) => {
    const brr = calcBrr(s.deal, s.A);
    const y = holdYear({ monthlyRent: brr.rent, loan: brr.refiLoan, balance: brr.refiLoan, rate: s.A.refi.rate, A: s.A, serviceCharge: deal.serviceCharge });
    const monthly = y.net / 12;
    const slack = Math.max(5000, target);
    let verdict = 'fails';
    if (brr.moneyLeftIn <= target && monthly > 0) verdict = 'works';
    else if (brr.moneyLeftIn <= target + slack && monthly > 0) verdict = 'tight';
    return { id: s.id, label: s.label, moneyLeftIn: brr.moneyLeftIn, monthly, verdict };
  });
}

/**
 * Overall deal score out of 100. Weighted on what matters for BRR: how much
 * cash stays in, cashflow after refinance, rental cover headroom, and whether
 * the ARV is backed by street evidence.
 */
export function dealScore(input) {
  return Math.round(dealScoreParts(input).reduce((sum, p) => sum + p.points, 0));
}

const pounds = (n) => (n < 0 ? '-' : '') + '£' + Math.abs(Math.round(n)).toLocaleString('en-GB');
const clamp01 = (n) => Math.max(0, Math.min(1, n));

/** What the score is made of: { id, label, points, max, good, detail }. `good` is at least half its points. */
export function dealScoreParts({ brr, monthly, target, ceilingStatus }) {
  const part = (id, label, share, max, detail) => ({ id, label, points: share * max, max, good: share >= 0.5, detail });
  const left = brr.cashIn > 0 ? clamp01(1 - (brr.moneyLeftIn - target) / Math.max(brr.cashIn * 0.5, 1)) : 0;
  const ceiling = { within: 1, near: 0.6, over: 0.15 }[ceilingStatus] ?? 0.6;
  return [
    part('left', 'Money left in', left, 40, `${pounds(brr.moneyLeftIn)} stays in. Your target is ${pounds(target)} or less`),
    part('cashflow', 'Monthly cashflow', clamp01(monthly / 300), 25, `${pounds(monthly)} a month after tax. £300 or more scores in full`),
    part('cover', 'Rent cover', clamp01((brr.icrCover - 1) / 0.6), 15, `Rent is ${Number(brr.icrCover || 0).toFixed(2)} times what the lender needs. 1.60 or more scores in full`),
    {
      ...part('ceiling', 'Value after works', ceiling, 20, {
        within: 'Within what homes on the street have sold for', near: 'Close to the most a home on the street has sold for', over: 'More than any home on the street has sold for',
      }[ceilingStatus] || 'Not checked against sold prices on the street yet'),
      good: ceilingStatus === 'within',
    },
  ];
}
