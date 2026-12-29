// Pure mortgage amortisation, ERC break-even, and UK HPI indexation calculations (shared client/server).

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const parseYm = (dateOrYm) => {
  const s = String(dateOrYm || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : null;
};

const addMonthsYm = (ym, delta) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

const monthsBetweenYm = (fromYm, toYm) => {
  const [fy, fm] = fromYm.split('-').map(Number);
  const [ty, tm] = toYm.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
};

/** Calculate monthly mortgage payment for interest-only or capital-and-interest repayment loans. */
export function calculateMonthlyPayment(principal, annualRatePct, termMonths, repaymentType = 'interest_only') {
  const p = Number(principal) || 0;
  const r = (Number(annualRatePct) || 0) / 100 / 12;
  if (p <= 0) return 0;
  if (repaymentType !== 'repayment') return round2(p * r);
  const n = Math.max(1, Math.round(Number(termMonths) || 300));
  if (r === 0) return round2(p / n);
  const factor = (1 + r) ** n;
  return round2((p * r * factor) / (factor - 1));
}

function remainingTermMonths(loan, startYm) {
  if (loan.term_end) {
    const endYm = parseYm(loan.term_end);
    if (endYm) return Math.max(1, monthsBetweenYm(startYm, endYm));
  }
  if (Number(loan.term_months) > 0) return Math.max(1, Math.round(Number(loan.term_months)));
  return 300;
}

/**
 * Step a loan month-by-month, switching to revert_rate after fixed_until when present.
 * Returns [{ month, openingBalance, payment, interest, principal, closingBalance, ratePct, isRevertRate }].
 */
export function amortisationSchedule(loan, { asOf, months = 60 } = {}) {
  const startYm = parseYm(asOf || loan?.balance_as_of) || new Date().toISOString().slice(0, 7);
  const fixEndYm = parseYm(loan?.fixed_until);
  const isRepayment = loan?.repayment_type === 'repayment';
  const baseRate = Number(loan?.rate) || 0;
  const revertRate = loan?.revert_rate != null && loan.revert_rate !== '' ? Number(loan.revert_rate) : null;
  let balance = Math.max(0, Number(loan?.balance) || 0);
  if (balance <= 0) return [];

  let remTerm = remainingTermMonths(loan, startYm);
  const limit = Math.min(Math.max(1, Math.round(Number(months) || 60)), loan?.term_end ? remTerm : 480);
  const fixedPayment = Number(loan?.monthly_payment) > 0 ? Number(loan.monthly_payment) : null;
  const rows = [];

  for (let i = 0; i < limit && balance > 0.005; i++) {
    const month = addMonthsYm(startYm, i + 1);
    const isRevertRate = Boolean(fixEndYm && revertRate != null && month > fixEndYm);
    const ratePct = isRevertRate ? revertRate : baseRate;
    const r = ratePct / 100 / 12;
    const interest = round2(balance * r);
    let payment;
    let principal;

    if (!isRepayment) {
      payment = round2(interest);
      principal = 0;
    } else {
      const target = fixedPayment && !isRevertRate
        ? fixedPayment
        : calculateMonthlyPayment(balance, ratePct, Math.max(1, remTerm - i), 'repayment');
      principal = Math.max(0, round2(Math.min(balance, target - interest)));
      payment = round2(interest + principal);
    }

    const closingBalance = round2(Math.max(0, balance - principal));
    rows.push({
      month,
      openingBalance: round2(balance),
      payment,
      interest,
      principal,
      closingBalance,
      ratePct,
      isRevertRate,
    });
    balance = closingBalance;
  }

  return rows;
}

/** Advance the balance and remaining term together, including implicit terms. */
export function projectLoan(loan, asOf, months = 60) {
  const current = currentEstimatedBalance(loan, asOf);
  const term = remainingTermMonths(loan, parseYm(loan.balance_as_of || asOf));
  const effective = { ...loan, balance: current.balance, balance_as_of: asOf,
    term_months: Math.max(1, term - current.monthsElapsed) };
  const schedule = amortisationSchedule(effective, { asOf, months });
  return { current, schedule, termMonths: remainingTermMonths(effective, parseYm(asOf)),
    monthlyPayment: schedule[0]?.payment ?? 0, ratePct: schedule[0]?.ratePct ?? loan.rate };
}

/** Estimate a repayment loan's current balance by stepping from balance_as_of to asOfDate. */
export function currentEstimatedBalance(loan, asOfDate) {
  const recorded = round2(Math.max(0, Number(loan?.balance) || 0));
  const anchorYm = parseYm(loan?.balance_as_of);
  const targetYm = parseYm(asOfDate);
  if (loan?.repayment_type !== 'repayment' || !anchorYm || !targetYm || targetYm <= anchorYm || recorded <= 0) {
    return { balance: recorded, isEstimate: false, principalPaidSinceAnchor: 0, monthsElapsed: 0 };
  }
  const elapsed = monthsBetweenYm(anchorYm, targetYm);
  if (elapsed <= 0) {
    return { balance: recorded, isEstimate: false, principalPaidSinceAnchor: 0, monthsElapsed: 0 };
  }
  const sched = amortisationSchedule(loan, { asOf: anchorYm, months: elapsed });
  const finalBalance = sched.length ? sched.at(-1).closingBalance : recorded;
  return {
    balance: finalBalance,
    isEstimate: true,
    principalPaidSinceAnchor: round2(Math.max(0, recorded - finalBalance)),
    monthsElapsed: sched.length,
  };
}

/** Break-even calculator for switching out of a fixed rate early with an ERC and fee. */
export function ercBreakEven({ balance, currentRatePct, newRatePct, ercPercent = 0, refinanceFeeGbp = 0, monthsLeftOnFix = 12 }) {
  const bal = Math.max(0, Number(balance) || 0);
  const curRate = Number(currentRatePct) || 0;
  const newRate = Number(newRatePct) || 0;
  const ercPct = Math.max(0, Number(ercPercent) || 0);
  const fee = Math.max(0, Number(refinanceFeeGbp) || 0);
  const ercCost = round2((bal * ercPct) / 100);
  const totalSwitchCost = round2(ercCost + fee);
  const monthlySaving = round2((bal * (curRate - newRate)) / 1200);
  const breakEvenMonths = monthlySaving > 0 ? Math.ceil(totalSwitchCost / monthlySaving) : null;
  return {
    ercCost,
    refinanceFeeGbp: round2(fee),
    totalSwitchCost,
    monthlySaving,
    breakEvenMonths,
    worthSwitchingBeforeFixEnd: breakEvenMonths != null && breakEvenMonths < Math.max(0, Number(monthsLeftOnFix) || 0),
  };
}

/**
 * Pure UK HPI indexation helper. Never invents values when index points are missing.
 * series: [{ month: 'YYYY-MM', index_value: number }]
 */
export function estimateHpiValue({ baseValue, baseMonth, targetMonth, series }) {
  const val = Number(baseValue);
  const bYm = parseYm(baseMonth);
  const tYm = parseYm(targetMonth) || new Date().toISOString().slice(0, 7);
  if (!Number.isFinite(val) || val <= 0 || !bYm) {
    return { unavailable: true, reason: 'Add a purchase price or valuation with a date first.' };
  }
  const clean = (Array.isArray(series) ? series : [])
    .filter((p) => p && parseYm(p.month) && Number(p.index_value) > 0)
    .map((p) => ({ month: parseYm(p.month), index_value: Number(p.index_value) }))
    .sort((a, b) => a.month.localeCompare(b.month));
  if (clean.length < 2) {
    return { unavailable: true, reason: 'Not enough HM Land Registry UK HPI data points cached yet.' };
  }

  const baseCandidates = clean.filter((p) => p.month <= bYm);
  const latestCandidates = clean.filter((p) => p.month <= tYm);
  if (!baseCandidates.length || !latestCandidates.length) {
    return { unavailable: true, reason: 'The available UK HPI series does not cover the anchor date.' };
  }

  const basePt = baseCandidates.at(-1);
  const latestPt = latestCandidates.at(-1);
  const ratio = latestPt.index_value / basePt.index_value;
  const estimatedValue = Math.round(val * ratio);
  const changePct = Math.round((ratio - 1) * 1000) / 10;

  return {
    unavailable: false,
    isEstimate: true,
    estimatedValue,
    changePct,
    baseMonthUsed: basePt.month,
    baseIndex: basePt.index_value,
    latestMonthUsed: latestPt.month,
    latestIndex: latestPt.index_value,
  };
}
