// Default assumptions. Every deal uses these unless the deal overrides a value.
// Users edit them on the Assumptions page.

export const DEFAULT_ASSUMPTIONS = {
  buyer: {
    type: 'company', // 'company' | 'individual'
    nation: 'england', // 'england' | 'scotland' | 'wales'
    ownsOtherHome: true, // individuals only: triggers the additional-dwelling surcharge
    owners: [
      { name: 'Owner 1', income: 50000, share: 1 },
    ],
    propertyRates2027: false, // apply 22/42/47% property income rates (from April 2027)
  },
  purchase: {
    legals: 1800,
    survey: 400,
    otherFees: 0,
  },
  bridging: {
    use: true,
    ltv: 0.75,
    monthlyRate: 0.0085,
    arrangementPct: 0.02,
    exitPct: 0,
  },
  refurb: {
    contingencyPct: 0.1,
    holdingPerMonth: 300, // council tax, empty-property insurance, utilities
    lettingMonths: 6, // months empty before the first rent, when the first mortgage is kept for longer
  },
  refi: {
    ltv: 0.75,
    rate: 0.052,
    termYears: 25,
    repayment: 'interest_only', // 'interest_only' | 'repayment'
    productFeePct: 0.01,
    brokerFee: 500,
    valuationFee: 450,
    legals: 900,
    icrStressRate: 0.055,
    remortgageMonths: 24, // how long the first mortgage is kept before it is replaced
  },
  operating: {
    voidPct: 0.04,
    managementPct: 0.12,
    maintenancePct: 0.08,
    insurance: 450,
    compliance: 300, // gas safety, EICR, licensing, deposit protection
    other: 0,
  },
  growth: {
    housePrice: 0.03,
    rent: 0.03,
    indexFund: 0.07,
    fixYears: 5,
    rateAfterFix: 0.055,
  },
  exit: {
    sellingPct: 0.015,
  },
};

/** Months to refinance on a new deal bought with a bridge or cash. */
export const BRIDGE_MONTHS = 6;
/** The longest a first mortgage can be kept in a remortgage plan: five years. */
export const MAX_REMORTGAGE_MONTHS = 60;
export const remortgageMonths = (A) => Number(A?.refi?.remortgageMonths) || DEFAULT_ASSUMPTIONS.refi.remortgageMonths;

/**
 * The months to use when a deal changes to `mode`. Months someone chose are kept. A default, or none,
 * becomes the default of the new plan, because a bridge and a mortgage are kept for very different times.
 */
export function monthsForMode(mode, current, A) {
  const own = Number(current) > 0 && ![BRIDGE_MONTHS, remortgageMonths(A)].includes(Number(current));
  if (own) return Number(current);
  return mode === 'remortgage' ? remortgageMonths(A) : BRIDGE_MONTHS;
}

/** How a new deal is paid for: a mortgage, then a new one on the value after works two years on (F-620). */
export const NEW_DEAL_PLAN = { purchaseMode: 'remortgage', monthsToRefi: DEFAULT_ASSUMPTIONS.refi.remortgageMonths };

/**
 * How a deal is paid for, and after how many months it is refinanced. Every plan refinances: one saved as keeping its
 * first mortgage, or with no plan at all, is remortgaged after the usual wait (F-620). Months of 0 meant the mortgage was kept.
 */
export function planOf(deal, A) {
  const given = deal.monthsToRefi === undefined || deal.monthsToRefi === null || deal.monthsToRefi === '' ? null : Number(deal.monthsToRefi);
  const months = Number.isFinite(given) && given !== null ? Math.max(0, given) : null;
  if (deal.purchaseMode === 'mortgage') return { purchaseMode: 'remortgage', monthsToRefi: remortgageMonths(A) };
  const bridge = deal.purchaseMode === 'refinance' || (deal.purchaseMode !== 'remortgage' && months > 0);
  return bridge ? { purchaseMode: 'refinance', monthsToRefi: months ?? BRIDGE_MONTHS } : { purchaseMode: 'remortgage', monthsToRefi: months || remortgageMonths(A) };
}

export const DEFAULT_BUY_BOX = {
  areas: [],
  maxPrice: 160000,
  maxLeftIn: 10000,
  minYield: 0.08,
  minCashflow: 100,
};

export const DEFAULT_SETTINGS = {
  cashPot: 60000,
  regionFactor: 1, // refurb cost multiplier for your area
};

export const PROPERTY_TYPES = [
  { value: 'terraced', label: 'Terraced' },
  { value: 'semi-detached', label: 'Semi-detached' },
  { value: 'detached', label: 'Detached' },
  { value: 'flat', label: 'Flat' },
  { value: 'bungalow', label: 'Bungalow' },
  { value: 'caravan', label: 'Caravan' },
];

export const STAGES = ['Lead', 'Viewed', 'Offered', 'Accepted', 'Refurb', 'Refinanced', 'Dropped'];

export const EPC_BANDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

export function mergeAssumptions(base, override) {
  if (!override) return base;
  const out = { ...base };
  for (const key of Object.keys(override)) {
    const value = override[key];
    if (value === undefined) continue;
    out[key] =
      value && typeof value === 'object' && !Array.isArray(value) && base[key] && typeof base[key] === 'object'
        ? { ...base[key], ...value }
        : value;
  }
  return out;
}

/** Deal stages: Lead first and Dropped last are fixed; the ones between come from Settings. */
export function dealStages(settings) {
  const middle = Array.isArray(settings?.stages) && settings.stages.length
    ? settings.stages.filter((s) => s && s !== 'Lead' && s !== 'Dropped')
    : STAGES.filter((s) => s !== 'Lead' && s !== 'Dropped');
  return ['Lead', ...middle, 'Dropped'];
}

// The point at which a deal leaves the prospect list is independent of
// purchase milestones. An empty mapping disables that automatic transition.
export function milestoneStage(settings, event) {
  const defaults = { accepted: 'Accepted', completion: 'Refurb', refinance: 'Refinanced' };
  const target = settings?.[event + 'Stage'] ?? defaults[event];
  return dealStages(settings).slice(1, -1).includes(target) ? target : '';
}

export function nextMilestone(deal, settings, event) {
  const target = milestoneStage(settings, event);
  const stages = dealStages(settings);
  const index = stages.indexOf(deal.stage);
  return target && index >= 0 && stages.indexOf(target) > index ? target : deal.stage;
}

/** The stage from which a deal is no longer a prospect (Settings › Deals › Deal stages). */
export function inactiveFrom(settings) {
  const stages = dealStages(settings);
  return stages.includes(settings?.inactiveFrom) ? settings.inactiveFrom : stages.includes('Accepted') ? 'Accepted' : 'Dropped';
}

/** Accepted (or the chosen stage) and later, and Dropped, are inactive: hidden from Deals by default. */
export function isInactiveDeal(deal, settings) {
  const stages = dealStages(settings);
  const i = stages.indexOf(deal?.stage);
  return deal?.stage === 'Dropped' || (i >= 0 && i >= stages.indexOf(inactiveFrom(settings)));
}
