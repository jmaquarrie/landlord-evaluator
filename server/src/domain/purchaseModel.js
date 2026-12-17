import { canModel, earliestStart, projectReleases, simulate, scenario } from '../../../src/lib/investor.js';
import { readState } from './state.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions } from '../../../src/lib/defaults.js';
import { business } from './investor.js';
import { badRequest } from './errors.js';

// Shared by the API, the MCP tool and the optional context sent to Hermes.
export async function modelPurchases(db,body) {
const { entity_id, ids, stress = {}, starts = {}, project_ids = [] } = body || {};
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
if (
  !isObject(stress) ||
  !isObject(starts) ||
  !Array.isArray(project_ids) ||
  new Set(project_ids).size !== project_ids.length
)
  throw badRequest('Check the scenario settings and projects.');
if (typeof entity_id !== 'string' || !entity_id || !Array.isArray(ids) || new Set(ids).size !== ids.length)
  throw badRequest('Choose one buyer and distinct deals.');
for (const [k, v] of Object.entries(stress)) {
  if (k === 'portfolio' && typeof v === 'boolean') continue;
  if (
    !['delay', 'void', 'rate', 'works', 'value'].includes(k) ||
    !Number.isFinite(v) ||
    v < 0 ||
    (['delay', 'void'].includes(k) && !Number.isSafeInteger(v)) ||
    (k === 'value' && v > 100)
  )
    throw badRequest('Invalid scenario assumption.');
}
const state = await readState(db);
const overview = await business(db, entity_id);
const f = overview.forecasts[0];
if (
  Object.entries(starts).some(
    ([id, n]) => !ids.includes(id) || !Number.isInteger(n) || n < 0 || n >= f.base.rows.length,
  )
)
  throw badRequest('Start each purchase within the forecast.');
const releases = projectReleases(overview.projects, f).filter((p) => project_ids.includes(p.id));
if (releases.length !== project_ids.length) throw badRequest('Choose a scheduled refinance for this buyer.');
const options = { starts, releases };
const proposals = (changes) =>
  ids.map((id) => {
    const d = state.deals.find((x) => x.id === id);
    if (!d || !canModel(d, state.settings, entity_id)) throw badRequest('Choose uncommitted deals.');
    const s = scenario(
      d,
      mergeAssumptions(DEFAULT_ASSUMPTIONS, state.assumptions || {}),
      { ...DEFAULT_BUY_BOX, ...state.buyBox },
      changes,
      f.buyer,
    );
    if (s.missing.length) throw badRequest('Complete price, valuation and rent first.');
    return s;
  });
const selected = proposals(stress);
const reference = simulate(f, proposals({}), {}, options);
return {
  entity_id,
  starts,
  releases,
  availableToday: f.available,
  baseline: {
    low: reference.low,
    opening: reference.opening,
    monthly: reference.monthly,
    upfront: reference.upfront,
  },
  purchases: selected.map((s) => ({
    id: s.id,
    name: s.address,
    source: '#/deal/' + encodeURIComponent(s.id),
    earliest: earliestStart(f, selected, s, stress, options),
    cashIn: s.brr.cashIn,
    netRelease: s.brr.released,
    refinanceMonth: (Object.hasOwn(starts, s.id) ? starts[s.id] : 0) + s.brr.months,
    monthlyAfterTax: s.monthly,
    monthlyPreTax: s.beforeTax,
  })),

  ids,
  stress,
  source: f.cashSource,
  reserve: f.reserveTarget,
  committed: f.committed,
  missing: [...f.missing, ...f.incomplete.map((name) => 'Check costs for ' + name)],
  basis:
    'One buyer. Costs reserved at each start. Start offsets are whole months from now. The 12-month bank forecast is pre-tax. Monthly net estimates are after tax. Refinance figures are estimates, with project proceeds included only when selected.',
  ...simulate(f, selected, stress, options),
};
}
