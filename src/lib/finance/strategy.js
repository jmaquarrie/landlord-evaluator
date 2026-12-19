// Income for strategies other than a single let: an HMO let room by room, or serviced
// accommodation (SA) let by the night. Each turns into what the BRR engine understands: a monthly
// income figure plus running-cost changes (voids, a management % that includes platform fees and
// cleaning, and fixed yearly costs such as bills and licences). Pure functions, no I/O.

export const STRATEGY_DEFAULTS = {
  hmo: {
    rooms: [],               // [{ name, rent }] rent per calendar month, bills included
    billsPerMonth: 450,      // gas, electricity, water, broadband, TV licence, council tax
    licencePerYear: 250,     // HMO licence fee spread over its 5 years, plus renewals
    fireSafetyPerYear: 300,  // alarm servicing, emergency lighting, extinguishers
    voidPct: 0.06,
    managementPct: 0.15,
    furnishing: 0,           // one-off, added to the works
  },
  sa: {
    nightlyRate: 0,
    occupancyPct: 0.65,
    avgStayNights: 3,
    cleaningPerStay: 45,     // cleaning and laundry per changeover
    platformFeePct: 0.15,    // Airbnb/Booking.com host fee
    managementPct: 0.2,      // co-host or management company; 0 if you run it yourself
    utilitiesPerMonth: 350,  // bills, broadband, streaming, consumables
    councilTaxOrRatesPerYear: 0,
    licencePerYear: 0,       // short-let registration or planning fee where it applies
    furnishing: 0,
    lenderRent: 0,           // monthly rent a holiday-let lender will count; 0 = use a long-let figure
  },
};

const n = (v, d = 0) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d);
const DAYS_PER_MONTH = 365 / 12;

export function strategyOf(deal) {
  return deal?.strategy === 'hmo' || deal?.strategy === 'sa' ? deal.strategy : 'single';
}

/** HMO room rents → monthly income and running-cost changes. */
export function hmoIncome(input = {}) {
  const c = { ...STRATEGY_DEFAULTS.hmo, ...input };
  const rooms = (Array.isArray(c.rooms) ? c.rooms : []).map((r, i) => ({ name: r?.name || `Room ${i + 1}`, rent: Math.max(0, n(r?.rent)) }));
  const grossMonthly = rooms.reduce((s, r) => s + r.rent, 0);
  const fixedYearly = n(c.billsPerMonth) * 12 + n(c.licencePerYear) + n(c.fireSafetyPerYear);
  return {
    strategy: 'hmo',
    rooms,
    roomCount: rooms.length,
    averageRoomRent: rooms.length ? grossMonthly / rooms.length : 0,
    grossMonthly,
    voidPct: Math.min(0.9, Math.max(0, n(c.voidPct))),
    managementPct: Math.min(0.9, Math.max(0, n(c.managementPct))),
    fixedYearly,
    furnishing: Math.max(0, n(c.furnishing)),
    lenderRent: grossMonthly, // HMO lenders lend on the room rents
    lines: [
      { label: 'Bills', yearly: n(c.billsPerMonth) * 12 },
      { label: 'HMO licence', yearly: n(c.licencePerYear) },
      { label: 'Fire safety', yearly: n(c.fireSafetyPerYear) },
    ],
  };
}

/**
 * SA nightly income → monthly income. Occupancy is the void, so the engine's void is 0; platform
 * fees, management and cleaning become a share of income so they grow with it.
 */
export function saIncome(input = {}) {
  const c = { ...STRATEGY_DEFAULTS.sa, ...input };
  const occupancy = Math.min(1, Math.max(0, n(c.occupancyPct)));
  const nightsPerMonth = DAYS_PER_MONTH * occupancy;
  const grossMonthly = Math.max(0, n(c.nightlyRate)) * nightsPerMonth;
  const staysPerMonth = nightsPerMonth / Math.max(1, n(c.avgStayNights, 1));
  const cleaningMonthly = staysPerMonth * Math.max(0, n(c.cleaningPerStay));
  const cleaningPct = grossMonthly > 0 ? cleaningMonthly / grossMonthly : 0;
  const platformPct = Math.max(0, n(c.platformFeePct));
  const mgmtPct = Math.max(0, n(c.managementPct));
  const fixedYearly = n(c.utilitiesPerMonth) * 12 + n(c.councilTaxOrRatesPerYear) + n(c.licencePerYear);
  return {
    strategy: 'sa',
    nightsPerMonth,
    staysPerMonth,
    grossMonthly,
    cleaningMonthly,
    voidPct: 0,
    managementPct: Math.min(0.95, mgmtPct + platformPct + cleaningPct),
    parts: { management: mgmtPct, platform: platformPct, cleaning: cleaningPct },
    fixedYearly,
    furnishing: Math.max(0, n(c.furnishing)),
    lenderRent: n(c.lenderRent) > 0 ? n(c.lenderRent) : null,
    lines: [
      { label: 'Utilities and consumables', yearly: n(c.utilitiesPerMonth) * 12 },
      { label: 'Council tax or business rates', yearly: n(c.councilTaxOrRatesPerYear) },
      { label: 'Licence or registration', yearly: n(c.licencePerYear) },
    ],
  };
}

/** Income summary for a deal's strategy, or null for a single let. */
export function strategyIncome(deal) {
  const s = strategyOf(deal);
  if (s === 'hmo') return hmoIncome(deal.hmo);
  if (s === 'sa') return saIncome(deal.sa);
  return null;
}

/**
 * What the engine needs: inputs (rent, refiRent, refurbCost) and the operating-cost overrides.
 * `baseRent` is the long-let rent, used for the refinance when an SA lender figure isn't given.
 */
export function applyStrategy(inputs, A, deal) {
  const isDirect = deal?.monthsToRefi === 0 || (typeof deal?.monthsToRefi === 'string' && deal.monthsToRefi.trim() === '0') || inputs?.monthsToRefi === 0;
  const baseInputs = isDirect ? { ...inputs, monthsToRefi: 0 } : inputs;
  const inc = strategyIncome(deal);
  if (!inc) return { inputs: baseInputs, A, income: null };
  const refiRent = inc.lenderRent ?? baseInputs.rent;
  return {
    income: inc,
    inputs: { ...baseInputs, rent: inc.grossMonthly, refiRent, refurbCost: baseInputs.refurbCost + inc.furnishing },
    A: {
      ...A,
      operating: {
        ...A.operating,
        voidPct: inc.voidPct,
        managementPct: inc.managementPct,
        other: (A.operating.other || 0) + inc.fixedYearly,
      },
    },
  };
}
